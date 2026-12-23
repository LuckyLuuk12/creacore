"""Runs the cells of a notebook for CreaCore (docs/decisions/0058).

Reads one JSON message per line and writes one per line, each starting with
\x01. Uses only the standard library; IPython is not needed, but what
notebooks usually take from it (display, HTML, %magics, !commands) works.
"""
import ast
import base64
import builtins
import io
import json
import linecache
import os
import signal
import subprocess
import sys
import threading
import time
import traceback
import types

protocol = os.fdopen(os.dup(1), "wb", 0)
commands = os.fdopen(os.dup(0), "rb")
# Programs started by a cell write to the log, and get no input.
os.dup2(2, 1)
null = os.open(os.devnull, os.O_RDONLY)
os.dup2(null, 0)

lock = threading.Lock()
current = None
main_thread = threading.main_thread().ident


def send(message):
    message["run"] = current
    data = ("\x01" + json.dumps(message, default=str) + "\n").encode("utf-8", "replace")
    with lock:
        view = memoryview(data)
        while view:
            view = view[protocol.write(view):]


class Stream(io.TextIOBase):
    encoding = "utf-8"
    errors = "replace"

    def __init__(self, name):
        self.name = name
        self.parts = []
        self.size = 0
        self.guard = threading.RLock()

    def writable(self):
        return True

    def isatty(self):
        return False

    def fileno(self):
        return 2

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not " + type(text).__name__)
        with self.guard:
            self.parts.append(text)
            self.size += len(text)
            if self.size > 16384:
                self.flush()
        return len(text)

    def flush(self):
        with self.guard:
            text, self.parts, self.size = "".join(self.parts), [], 0
            if text:
                send({"kind": "stream", "name": self.name, "text": text})


sys.stdout, sys.stderr = Stream("stdout"), Stream("stderr")


def flush_all():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except Exception:
            pass


def ticker():
    while True:
        time.sleep(0.08)
        flush_all()


# ---- showing values ------------------------------------------------------------

METHODS = [
    ("text/html", "_repr_html_"),
    ("text/markdown", "_repr_markdown_"),
    ("image/svg+xml", "_repr_svg_"),
    ("image/png", "_repr_png_"),
    ("image/jpeg", "_repr_jpeg_"),
    ("text/latex", "_repr_latex_"),
    ("application/json", "_repr_json_"),
]


def bundle(value):
    data = {}
    if not isinstance(value, type):
        whole = getattr(value, "_repr_mimebundle_", None)
        if callable(whole):
            try:
                found = whole(include=None, exclude=None)
                data.update(found[0] if isinstance(found, tuple) else found or {})
            except Exception:
                pass
        for mime, name in METHODS:
            if mime in data:
                continue
            method = getattr(value, name, None)
            if not callable(method):
                continue
            try:
                found = method()
            except Exception:
                continue
            if isinstance(found, tuple):
                found = found[0]
            if found is not None:
                data[mime] = found
    if "text/plain" not in data:
        try:
            from pprint import pformat

            data["text/plain"] = pformat(value, compact=True, width=100) if isinstance(value, (dict, list, tuple, set)) else repr(value)
        except Exception as error:
            data["text/plain"] = "<%s: repr() failed: %s>" % (type(value).__name__, error)
    for mime, item in data.items():
        if isinstance(item, (bytes, bytearray)):
            data[mime] = base64.b64encode(item).decode("ascii")
    return data


def display(*values, raw=False, display_id=None, **_):
    flush_all()
    for value in values:
        send({"kind": "display", "data": dict(value) if raw else bundle(value), "id": display_id if isinstance(display_id, str) else None})


def update_display(value, *, display_id, **_):
    flush_all()
    send({"kind": "update", "data": bundle(value), "id": display_id})


def clear_output(wait=False):
    flush_all()
    send({"kind": "clear", "wait": bool(wait)})


def holder(mime):
    class Shown:
        def __init__(self, data=None, url=None, filename=None, **_):
            self.data = data
            if filename or (isinstance(data, str) and mime.startswith("image/") and os.path.isfile(data)):
                with open(filename or data, "rb") as file:
                    self.data = file.read()
            elif url or (isinstance(data, str) and mime == "image/png" and data.startswith("http")):
                self.data = None
                self.url = url or data

        def _repr_mimebundle_(self, **_):
            if self.data is None:
                return {"text/plain": getattr(self, "url", "")}
            kind = mime
            data = self.data
            if isinstance(data, bytes):
                if mime.startswith("image/"):
                    if data[:2] == b"\xff\xd8":
                        kind = "image/jpeg"
                    elif data[:3] == b"GIF":
                        kind = "image/gif"
                    elif data.lstrip()[:1] == b"<":
                        kind = "image/svg+xml"
                if kind in ("image/svg+xml", "text/html"):
                    data = data.decode("utf-8", "replace")
            return {kind: data, "text/plain": "<%s>" % kind}

    return Shown


def fake_ipython():
    """`from IPython.display import display, HTML` without IPython installed."""
    package = types.ModuleType("IPython")
    package.__path__ = []
    shown = types.ModuleType("IPython.display")
    for name, mime in {"HTML": "text/html", "Markdown": "text/markdown", "SVG": "image/svg+xml", "Image": "image/png", "Latex": "text/latex", "Math": "text/latex", "JSON": "application/json"}.items():
        setattr(shown, name, holder(mime))
    shown.display, shown.update_display, shown.clear_output = display, update_display, clear_output
    package.display = shown
    package.get_ipython = lambda: None
    sys.modules["IPython"] = package
    sys.modules["IPython.display"] = shown


def prepare_ipython():
    if "IPython.display" in sys.modules:
        return
    try:
        import IPython.display as shown
    except ImportError:
        return fake_ipython()
    places = [shown]
    for name in ("IPython.core.display_functions", "IPython.core.display"):
        if name in sys.modules:
            places.append(sys.modules[name])
    for place in places:
        place.display, place.update_display, place.clear_output = display, update_display, clear_output


BACKEND = '''
from matplotlib.backend_bases import FigureManagerBase as FigureManager
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas
import sys
def show(*args, **kwargs):
    sys.modules["__creacore_kernel__"].show_figures()
'''


class BackendFinder:
    """The place where matplotlib draws: pictures under the cell."""

    @staticmethod
    def find_spec(name, path=None, target=None):
        if name != "creacore_backend":
            return None
        from importlib.machinery import ModuleSpec

        return ModuleSpec(name, BackendFinder)

    @staticmethod
    def create_module(spec):
        return None

    @staticmethod
    def exec_module(module):
        exec(BACKEND, module.__dict__)


def show_figures():
    pyplot = sys.modules.get("matplotlib.pyplot")
    if not pyplot:
        return
    for number in pyplot.get_fignums():
        out = io.BytesIO()
        figure = pyplot.figure(number)
        figure.savefig(out, format="png", bbox_inches="tight")
        pyplot.close(figure)
        display({"image/png": base64.b64encode(out.getvalue()).decode("ascii"), "text/plain": repr(figure)}, raw=True)


# ---- %magics and !commands -------------------------------------------------------


def shell(command):
    """Runs a command and shows its output as it comes."""
    flush_all()
    process = subprocess.Popen(command, shell=isinstance(command, str), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    lines = []
    try:
        for line in process.stdout:
            text = line.decode("utf-8", "replace").replace("\r\n", "\n")
            lines.append(text.rstrip("\n"))
            sys.stdout.write(text)
        process.wait()
    except KeyboardInterrupt:
        process.kill()
        raise
    return lines


def magic(line):
    name, _, rest = line.partition(" ")
    rest = rest.strip()
    if name == "pip":
        shell([sys.executable, "-m", "pip"] + rest.split())
    elif name == "cd":
        os.chdir(os.path.expanduser(rest.strip("\"'") or "~"))
        print(os.getcwd())
    elif name == "pwd":
        return os.getcwd()
    elif name in ("time", "timeit"):
        started = time.perf_counter()
        value = run_code(rest, "<%time>")
        print("Time: %.4g s" % (time.perf_counter() - started))
        return value
    elif name in ("matplotlib", "load_ext", "autoreload", "config", "reload_ext"):
        return None
    elif name == "env":
        key, equals, value = rest.partition("=")
        if equals:
            os.environ[key.strip()] = value.strip()
        else:
            return os.environ.get(rest) if rest else dict(os.environ)
    else:
        raise NameError("%%%s is not supported here" % name)
    return None


def translate(code):
    """Turns !commands and %magics into calls, where Python would not understand the line."""
    lines = code.split("\n")
    first = next((i for i, l in enumerate(lines) if l.strip()), 0)
    head = lines[first] if lines else ""
    if head.startswith("%%"):
        name, _, rest = head[2:].partition(" ")
        body = "\n".join(lines[first + 1:])
        if name in ("time", "timeit"):
            return "__kernel_time__(%r)" % body
        if name in ("html", "HTML", "markdown", "svg", "latex"):
            mime = {"html": "text/html", "HTML": "text/html", "markdown": "text/markdown", "svg": "image/svg+xml", "latex": "text/latex"}[name]
            return "__kernel_show__({%r: %r}, raw=True)" % (mime, body)
        if name in ("bash", "sh", "cmd", "script"):
            return "__kernel_shell__(%r) and None" % body
        if name == "writefile":
            return "open(%r, 'w', encoding='utf-8').write(%r) and None" % (rest.strip(), body)
        if name == "capture":
            return body
        raise NameError("%%%%%s is not supported here" % name)
    try:
        ast.parse(code)
        return code
    except SyntaxError:
        pass
    out = []
    for line in lines:
        text = line.lstrip()
        indent = line[: len(line) - len(text)]
        if text.startswith("!"):
            out.append("%s__kernel_shell__(%r) and None" % (indent, text[1:]))
        elif text.startswith("%"):
            out.append("%s__kernel_magic__(%r)" % (indent, text[1:]))
        else:
            left, mark, right = text.partition(" = !")
            if mark and left.isidentifier():
                out.append("%s%s = __kernel_shell__(%r)" % (indent, left, right))
            elif text.rstrip().endswith("?") and text.rstrip(" ?").replace(".", "").isidentifier():
                out.append("%shelp(%s)" % (indent, text.rstrip(" ?")))
            else:
                out.append(line)
    return "\n".join(out)


# ---- running -----------------------------------------------------------------------

module = types.ModuleType("__main__")
module.__dict__["__builtins__"] = builtins
sys.modules["__creacore_kernel__"] = sys.modules["__main__"]
sys.modules["__main__"] = module
space = module.__dict__
space.update(display=display, __kernel_shell__=shell, __kernel_magic__=magic, __kernel_show__=display)


def timed(code):
    started = time.perf_counter()
    value = run_code(code, "<%%time>")
    print("Time: %.4g s" % (time.perf_counter() - started))
    return value


space["__kernel_time__"] = timed


def finish(value):
    """Lets `await` stand at the top of a cell."""
    import inspect

    if not inspect.iscoroutine(value):
        return value
    import asyncio

    global loop
    if loop is None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    return loop.run_until_complete(value)


loop = None


def run_code(code, name):
    tree = ast.parse(code, name)
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr) and not code.rstrip().endswith(";"):
        last = ast.Expression(tree.body.pop().value)
    flags = getattr(ast, "PyCF_ALLOW_TOP_LEVEL_AWAIT", 0)
    if tree.body:
        finish(eval(compile(tree, name, "exec", flags=flags), space))
    if last is not None:
        return finish(eval(compile(last, name, "eval", flags=flags), space))
    return None


def run(code, count):
    name = "Cell [%d]" % count
    if "IPython" in code:
        prepare_ipython()
    linecache.cache[name] = (len(code), None, [l + "\n" for l in code.split("\n")], name)
    try:
        value = run_code(translate(code), name)
        show_figures()
        flush_all()
        if value is not None:
            space["_"] = value
            send({"kind": "result", "data": bundle(value), "count": count})
        return True
    except SystemExit:
        flush_all()
        return True
    except BaseException as error:
        flush_all()
        frames = error.__traceback__
        while frames and frames.tb_frame.f_code.co_filename == __file__:
            frames = frames.tb_next
        lines = traceback.format_exception(type(error), error, frames)
        send({"kind": "error", "name": type(error).__name__, "value": str(error), "traceback": "".join(lines).rstrip("\n").split("\n")})
        return False


jobs = []
answers = []
ready = threading.Condition()


def interrupt():
    if os.name == "nt":
        signal.raise_signal(signal.SIGINT)
    else:
        signal.pthread_kill(main_thread, signal.SIGINT)


def listen():
    for line in commands:
        try:
            message = json.loads(line)
        except ValueError:
            continue
        kind = message.get("kind")
        if kind == "interrupt":
            if current is not None:
                interrupt()
            continue
        with ready:
            (answers if kind == "input" else jobs).append(message)
            ready.notify_all()
    os._exit(0)


def wait_for(queue):
    with ready:
        while not queue:
            # Short waits, so that an interrupt gets through on Windows.
            ready.wait(0.2)
        return queue.pop(0)


def ask(prompt="", secret=False):
    flush_all()
    answers.clear()
    send({"kind": "ask", "prompt": str(prompt), "secret": secret})
    text = wait_for(answers).get("text")
    if text is None:
        raise EOFError("No input was given")
    if not secret:
        print(str(prompt) + text)
    return text


builtins.input = ask


def main():
    global current
    import getpass

    getpass.getpass = lambda prompt="Password: ", stream=None: ask(prompt, True)
    os.environ["MPLBACKEND"] = "module://creacore_backend"
    sys.meta_path.insert(0, BackendFinder)
    sys.path[0] = os.getcwd()
    sys.argv = [""]
    signal.signal(signal.SIGINT, signal.default_int_handler)
    threading.Thread(target=listen, daemon=True).start()
    threading.Thread(target=ticker, daemon=True).start()
    send({"kind": "ready", "version": sys.version.split()[0], "path": sys.executable})
    count = 0
    while True:
        try:
            job = wait_for(jobs)
            count += 1
            current = job["id"]
            ok = False
            try:
                send({"kind": "start", "count": count})
                ok = run(job["code"], count)
            finally:
                flush_all()
                send({"kind": "done", "ok": ok, "count": count})
                current = None
        except KeyboardInterrupt:
            continue


main()
