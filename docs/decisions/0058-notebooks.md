# 0058: Notebooks run on the Python of the computer

**Context.** Jupyter notebooks (`.ipynb`) hold text, code and results. Running
them normally takes a Jupyter server and `ipykernel`.

**Decision.** The `notebooks` module reads and writes the format itself, and
runs cells with a small program of ours, `resources/notebook-kernel.py`:

- **Only the standard library.** It gets the Python that is there: a virtual
  environment beside the notebook first, then that of the computer, or the
  one in `notebooks.python`. `display`, rich results, common `%magics` and
  `!commands` work without IPython.
- **One process per notebook**, started and spoken to in the way of the
  extension host (`node.rs`): a JSON message per line.
- **Opening runs nothing** (ADR 0051). The first run of each opened notebook
  asks, unless `notebooks.confirmRun` is off.
- **HTML in results is cleaned** and shown apart from the app.

**Consequences.** Other languages and interactive widgets do not run. On the
web and on phones notebooks can be read and edited, not run.
