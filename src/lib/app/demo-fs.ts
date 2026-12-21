/**
 * In-memory demo folder for development in a plain browser and for tests.
 * Loaded only for paths under DEMO_ROOT, so the web build never fetches it.
 */
import type { FsEntry, ListOptions } from './native-project';


import { DEMO_ROOT } from './native-project';

const DEMO_FILES: Record<string, string> = {
	'README.md': '# Demo project\n',
	'package.json': '{}\n',
	'.gitignore': 'node_modules\n',
	'src/index.html': '<!DOCTYPE html>\n',
	'src/index.css': 'body {}\n',
	'src/index.js': 'console.log(1);\n',
	'src/app/App.svelte': '<h1>Hi</h1>\n',
	'src/app/App.test.ts':
		"import { describe, expect, it } from 'vitest';\nimport { capitalize, formatBytes } from '../lib/utils/strings/format';\n\ndescribe('format', () => {\n\tit('capitalizes', () => {\n\t\texpect(capitalize('crea')).toBe('Crea');\n\t});\n\n\tit('formats sizes', () => {\n\t\texpect(formatBytes(2048)).toBe('2.0 KB');\n\t});\n});\n",
	'src/lib/utils/strings/format.ts':
		"/** Helpers for showing values to people. */\n\nconst UNITS = ['B', 'KB', 'MB', 'GB'] as const;\n\nexport interface FormatOptions {\n\tdigits?: number;\n}\n\nexport function capitalize(text: string): string {\n\treturn text.charAt(0).toUpperCase() + text.slice(1);\n}\n\nexport function formatBytes(bytes: number, { digits = 1 }: FormatOptions = {}): string {\n\tlet value = bytes;\n\tlet unit = 0;\n\twhile (value >= 1024 && unit < UNITS.length - 1) {\n\t\tvalue /= 1024;\n\t\tunit++;\n\t}\n\treturn unit === 0 ? `${value} B` : `${value.toFixed(digits)} ${UNITS[unit]}`;\n}\n\nexport class Counter {\n\t#count = 0;\n\n\tincrement(): number {\n\t\treturn ++this.#count;\n\t}\n}\n\nexport const truncate = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);\n",
	'docs/guide/getting-started/intro.md': '# Intro\n',
	'assets/logo.png': 'base64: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',
	'docs/guide/manual.pdf': 'base64:JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUiA1IDAgUiA3IDAgUl0gL0NvdW50IDMgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA5IDAgUiA+PiA+PiAvQ29udGVudHMgNCAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCAxMzIgPj4Kc3RyZWFtCkJUIC9GMSAyOCBUZiA3MiA3MjAgVGQgKEhlbGxvIGZyb20gQ3JlYUNvcmUpIFRqIEVUCkJUIC9GMSAxNCBUZiA3MiA2ODAgVGQgKFBhZ2UgMSBvZiB0aGUgQ3JlYUNvcmUgZGVtbyBQREYuIFNlbGVjdCB0aGlzIHRleHQuKSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA5IDAgUiA+PiA+PiAvQ29udGVudHMgNiAwIFIgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL0xlbmd0aCAxMjQgPj4Kc3RyZWFtCkJUIC9GMSAyOCBUZiA3MiA3MjAgVGQgKFNlY29uZCBwYWdlKSBUaiBFVApCVCAvRjEgMTQgVGYgNzIgNjgwIFRkIChQYWdlIDIgb2YgdGhlIENyZWFDb3JlIGRlbW8gUERGLiBTZWxlY3QgdGhpcyB0ZXh0LikgVGogRVQKZW5kc3RyZWFtCmVuZG9iago3IDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL01lZGlhQm94IFswIDAgNjEyIDc5Ml0gL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgOSAwIFIgPj4gPj4gL0NvbnRlbnRzIDggMCBSID4+CmVuZG9iago4IDAgb2JqCjw8IC9MZW5ndGggMTIzID4+CnN0cmVhbQpCVCAvRjEgMjggVGYgNzIgNzIwIFRkIChUaGlyZCBwYWdlKSBUaiBFVApCVCAvRjEgMTQgVGYgNzIgNjgwIFRkIChQYWdlIDMgb2YgdGhlIENyZWFDb3JlIGRlbW8gUERGLiBTZWxlY3QgdGhpcyB0ZXh0LikgVGogRVQKZW5kc3RyZWFtCmVuZG9iago5IDAgb2JqCjw8IC9UeXBlIC9Gb250IC9TdWJ0eXBlIC9UeXBlMSAvQmFzZUZvbnQgL0hlbHZldGljYSA+PgplbmRvYmoKeHJlZgowIDEwCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMjcgMDAwMDAgbiAKMDAwMDAwMDI1MyAwMDAwMCBuIAowMDAwMDAwNDM2IDAwMDAwIG4gCjAwMDAwMDA1NjIgMDAwMDAgbiAKMDAwMDAwMDczNyAwMDAwMCBuIAowMDAwMDAwODYzIDAwMDAwIG4gCjAwMDAwMDEwMzcgMDAwMDAgbiAKdHJhaWxlcgo8PCAvU2l6ZSAxMCAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKMTEwNwolJUVPRgo=',
	'assets/models/lamp.bbmodel': "{\"meta\":{\"format_version\":\"4.10\",\"model_format\":\"free\",\"box_uv\":false},\"name\":\"lamp\",\"resolution\":{\"width\":16,\"height\":16},\"elements\":[{\"name\":\"base\",\"type\":\"cube\",\"uuid\":\"e-base\",\"from\":[-4,0,-4],\"to\":[4,2,4],\"origin\":[0,0,0],\"color\":0,\"faces\":{\"north\":{\"uv\":[0,0,16,4],\"texture\":0},\"east\":{\"uv\":[0,0,16,4],\"texture\":0},\"south\":{\"uv\":[0,0,16,4],\"texture\":0},\"west\":{\"uv\":[0,0,16,4],\"texture\":0},\"up\":{\"uv\":[0,0,16,16],\"texture\":0},\"down\":{\"uv\":[0,0,16,16],\"texture\":0}}},{\"name\":\"pole\",\"type\":\"cube\",\"uuid\":\"e-pole\",\"from\":[-1,2,-1],\"to\":[1,12,1],\"origin\":[0,2,0],\"color\":1,\"faces\":{\"north\":{\"uv\":[0,0,2,16],\"texture\":0},\"east\":{\"uv\":[0,0,2,16],\"texture\":0},\"south\":{\"uv\":[0,0,2,16],\"texture\":0},\"west\":{\"uv\":[0,0,2,16],\"texture\":0},\"up\":{\"uv\":[0,0,2,16],\"texture\":0},\"down\":{\"uv\":[0,0,2,16],\"texture\":0}}},{\"name\":\"shade\",\"type\":\"cube\",\"uuid\":\"e-shade\",\"from\":[-5,10,-5],\"to\":[5,16,5],\"origin\":[0,12,0],\"color\":2,\"faces\":{\"north\":{\"uv\":[0,0,16,16],\"texture\":0},\"east\":{\"uv\":[0,0,16,16],\"texture\":0},\"south\":{\"uv\":[0,0,16,16],\"texture\":0},\"west\":{\"uv\":[0,0,16,16],\"texture\":0},\"up\":{\"uv\":[0,0,16,16],\"texture\":0},\"down\":{\"uv\":[0,0,16,16],\"texture\":0}}}],\"outliner\":[{\"name\":\"lamp\",\"uuid\":\"g-lamp\",\"origin\":[0,0,0],\"children\":[\"e-base\",{\"name\":\"head\",\"uuid\":\"g-head\",\"origin\":[0,12,0],\"children\":[\"e-pole\",\"e-shade\"]}]}],\"textures\":[{\"name\":\"logo.png\",\"uuid\":\"t-logo\",\"path\":\"\",\"width\":48,\"height\":48,\"uv_width\":16,\"uv_height\":16,\"source\":\"data:image/png;base64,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\"}],\"animations\":[{\"uuid\":\"a-sway\",\"name\":\"sway\",\"loop\":\"loop\",\"length\":2,\"animators\":{\"g-head\":{\"name\":\"head\",\"type\":\"bone\",\"keyframes\":[{\"channel\":\"rotation\",\"time\":0,\"interpolation\":\"catmullrom\",\"data_points\":[{\"x\":0,\"y\":0,\"z\":-10}]},{\"channel\":\"rotation\",\"time\":1,\"interpolation\":\"catmullrom\",\"data_points\":[{\"x\":0,\"y\":0,\"z\":10}]},{\"channel\":\"rotation\",\"time\":2,\"interpolation\":\"catmullrom\",\"data_points\":[{\"x\":0,\"y\":0,\"z\":-10}]}]}}},{\"uuid\":\"a-spin\",\"name\":\"spin (Molang)\",\"loop\":\"loop\",\"length\":4,\"animators\":{\"g-lamp\":{\"name\":\"lamp\",\"type\":\"bone\",\"keyframes\":[{\"channel\":\"rotation\",\"time\":0,\"interpolation\":\"linear\",\"data_points\":[{\"x\":0,\"y\":\"q.anim_time * 90\",\"z\":0}]}]}}}]}",
	'assets/minecraft/models/block/crate.json': "{\n\t\"parent\": \"minecraft:block/cube_all\",\n\t\"textures\": {\n\t\t\"all\": \"block/crate\"\n\t}\n}",
	'assets/minecraft/textures/block/crate.png': "base64:iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAJ4klEQVR42n3XMagqd97H4du8zTRTTTONlY2NlY28YGVjY2VjcxorGxuLRZY9S5AQJERCDCGGICGGgIQYgoQYQgzEkCMhSFiXxcrGZqppppnqvs9sLrx3s/dO8VTf39H/p5F7nz37y9Oz/yEgJCKmQpUadRo0adGmQ5cefR4YMGTEmAmPTJkxZ8GSFWs2bNmx58CRE2cuXLlxJyElI+fZs4kAAkIiYipUqVGnQZMWbTp06dHngQFDRoyZ8MiUGXMWLFmxZsOWHXsOHDlx5sKVG3cSUjLySRHwVwEEhETEVKhSo06DJi3adOjSo88DA4aMGDPhkSkz5ixYsmLNhi079hw4cuLMhSs37iSkZOR/LQL+JoCAkIiYClVq1GnQpEWbDl169HlgwJARYyY8MmXGnAVLVqzZsGXHngNHTpy5cOXGnYSUjPxvRcDfBRAQEhFToUqNOg2atGjToUuPPg8MGDJizIRHpsyYs2DJijUbtuzYc+DIiTMXrty4k5CSkf+9CHhDAAEhETEVqtSo06BJizYduvTo8/DG0/MBQ0aMmfD8L//7Sivb2t9t2LJjz4EjJ85cuHLjTkJKRv5GETAVQEBIREyFKjXqNGjSok2HLr3p0/P+9PUPfbRNmTFnwfJP91ufs2PPgSMnzly4cuNOQkpGPi0C3hRAQEhETIUqNeo0aNKiTefNp+ddevTfLAmwTZkxZ8HyNfd7n3vgyIkzF67cuJOQkpG/WQS8JYCAkIiYClVq1GnQpEX7rafnHbr06L9VEmCbMmPOgmXJ/cHnHzlx5sKVG3cSUjLyt4qAmQACQiJiKlSpUadB8QWt2dPzNh269OjPSgJsU2bMWbAsuT/Yjpx835kLV27cSUjJyGdFwNsCCAiJiKlQpUb97T8e/++AtwXQoUuP/tslAbYpM+YsWJbcH2xHTpx974UrN+4kpGTkbxcB7wggICQipkKV2jv///h/B7wjgA5devTfKQmwTZkxZ8Gy5P5gO3LizMX3X7lxJyElI3+nCHhXAAEhETEVqtSov/v0vEHz3dd/8YNtwJARYyYl9yvbmg1bduxfcX/x/Vdu3ElIycjfLQLeE0BASERMhSq1956e12nQfK8kwDZgyIgxk5L7lW3Nhi079q+5v3rHjTsJKRn5e0XA+wIICImIqVB9/+l5jToNmu+XBNgGDBkxZlJyv7Kt2bBlx77k/uY9dxJSMvL3i4APBBAQEhFTofqBAOo0aH5QEmAbMGTEmEnJ/cq2ZsOWHfuS+5v33ElIycg/KAI+FEBASERM5cOn51Vq1GnQ/LAkwDZgyIgxk5L7lW3Nhi079iX3N9vduxJSMvIPi4CPBBAQEhFT+UgANeo0aH5UEmAbMGTEmEnJ/cq2ZsOWHfuS+5vt7l0JKRn5R0XAxwIICImIP379B7VsbTp06dEvuX+0TZkxZ8Gy5P5gO3LizIXrS/eJ96Vk5B8XASsBBIRExKuSAFubDl169EvuH21TZsxZsCy5P9iOnDhz4frSfeJ9KRn5qgj4RAABIRHxJyUBtjYduvTol9w/2qbMmLNgWXJ/sB05cebC9aX7xPtSMvJPioBPBRAQEhF/WhJga9OhS49+yf2jbcqMOQuWJfcH25ETZy5cX7pPvC8lI/+0CPhMAAEhEfFnJQG2Nh269OiX3D/apsyYs2BZcn+wHTlx5sL1pfvE+1Iy8s+KgM8FEBASEX9eEmBr06FLj37J/aNtyow5C5Yl9wfbkRNnLlxfuk+8LyUj/7wI2AggICTa/PGPt8rGzyg16jRobkp+Rm0DhowYMym5X9nWbNiyY19yf7PdSbwvJSPfFAFfCCAgJPriRcAXAqhRp0Hzi5IA24AhI8ZMSu5XtjUbtuzYl9zfbHcS70vJyL8oAr4UQEBI9OWLgC8FUKNOg+aXJQG2AUNGjJmU3K9sazZs2bEvub/Z7iTel5KRf1kEfCWAgJDoqxcBXwmgRp0Gza9KAmwDhowYMym5X9nWbNiyY19yf7PdSbwvJSP/qgj4WgABIdHXLwK+FkCNOg2aX5cE2AYMGTFmUnK/sq3ZsGXHvuT+ZruTeF9KRv51EbATQEBItHsRsBNAjToNmruSANuAISPGTEruV7Y1G7bs2Jfc32x3Eu9Lych3RcA3AggIiYi/KfkZtbXp0KVHv+T+0TZlxpwFy5L7g+3IiTMXri/dJ96XkpF/UwR8K4CAkIj42//8f/B/BHwrgA5devS/LQmwTZkxZ8Gy5P5gO3LizIXri/u7dyWkZOTfFgHfCSAgJCL+riTgOwF06NKj/11JgG3KjDkLliX3B9uRE2cuXF/c370rISUj/64I+F4AASERMZXvXx3R+l4AHbr06H9fEmCbMmPOgmXJ/cF25MSZC1du3nMnISUj/74I+EEAASERMZUfXhPwgwA6dOnR/6EkwDZlxpwFy5L7g+3IiTMXrty8505CSkb+QxHwowACQiJiKlR//O+I1o8C6NClR//HkgDblBlzFixL7g+2IyfOXLh6x407CSkZ+Y9FwE8CCAiJiKlQpUb9Jz+jNH8q+Rm1DRgyYsyk5H5lW7Nhy479K+4vvv/KjTsJKRn5T0XAzwIICImIqVClRv1nATR/LgmwDRgyYsyk5H5lW7Nhy479K+4vvv/KjTsJKRn5z0XALwIICImIqVClRp3GLwJ+KQmwDRgyYsyk5H5lW7Nhy479n+7PvvfClRt3ElIy8l+KgJMAAkIiYipUqVGnQfNUEmAbMGTEmEnJ/cq2ZsOWHfuX7k++78yFKzfuJKRk5Kci4FcBBIRExFSoUqNOgyatX1/96/TwqwCGjBgz+bUkwLZmw5Ydew4+/8iJMxeu3LiTkJKR/1oE/CaAgJCImApVatRp0KRF+7f/jnj4TQBDRoyZ/FYSYFuzYcuOvc89cOTEmQtXbtxJSMnIfysCzgIICImIqVClRp0GTVq06dCld/Yzei75GbVNmTFnwfJP91ufs2PPgSMnzly4cuNOQkpGfi4CfhdAQEhETIUqNeo0aNKiTYcuPfq/v/6fHo+/C2DGnAXL3/8IWPu7DVt27Dlw5MSZC1du3ElIych/LwL+IYCAkIiYClVq1GnQpEWbDl169HlgwJARYyY8MmXGnAVLVqzZsGXHngNHTpy5cOXGnYSUjPwfRcA/BRAQEhFToUqNOg2atGjToUuPPg8MGDJizIRHpsyYs2DJijUbtuzYc+DIiTMXrty4k5CSkf+zCPiXAAJCImIqVKlRp0GTFm06dOnR54EBQ0aMmfDIlBlzFixZsWbDlh17Dhw5cebClRt3ElIy8n8VAVcBBIRExFSoUqNOgyYt2nTo0qPPAwOGjBgz4ZEpM+YsWLJizYYtO/YcOHLizIUrN+4kpGTk16dn/wePKJb8TLTZhQAAAABJRU5ErkJggg==",
	'assets/models/robot.geo.json': "{\n\t\"format_version\": \"1.12.0\",\n\t\"minecraft:geometry\": [\n\t\t{\n\t\t\t\"description\": {\n\t\t\t\t\"identifier\": \"geometry.robot\",\n\t\t\t\t\"texture_width\": 64,\n\t\t\t\t\"texture_height\": 64\n\t\t\t},\n\t\t\t\"bones\": [\n\t\t\t\t{\n\t\t\t\t\t\"name\": \"body\",\n\t\t\t\t\t\"pivot\": [\n\t\t\t\t\t\t0,\n\t\t\t\t\t\t8,\n\t\t\t\t\t\t0\n\t\t\t\t\t],\n\t\t\t\t\t\"cubes\": [\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"origin\": [\n\t\t\t\t\t\t\t\t-4,\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t-2\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"size\": [\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t10,\n\t\t\t\t\t\t\t\t4\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"uv\": [\n\t\t\t\t\t\t\t\t16,\n\t\t\t\t\t\t\t\t16\n\t\t\t\t\t\t\t]\n\t\t\t\t\t\t}\n\t\t\t\t\t]\n\t\t\t\t},\n\t\t\t\t{\n\t\t\t\t\t\"name\": \"head\",\n\t\t\t\t\t\"parent\": \"body\",\n\t\t\t\t\t\"pivot\": [\n\t\t\t\t\t\t0,\n\t\t\t\t\t\t18,\n\t\t\t\t\t\t0\n\t\t\t\t\t],\n\t\t\t\t\t\"cubes\": [\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"origin\": [\n\t\t\t\t\t\t\t\t-4,\n\t\t\t\t\t\t\t\t18,\n\t\t\t\t\t\t\t\t-4\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"size\": [\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t8\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"uv\": [\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t0\n\t\t\t\t\t\t\t]\n\t\t\t\t\t\t}\n\t\t\t\t\t]\n\t\t\t\t},\n\t\t\t\t{\n\t\t\t\t\t\"name\": \"leg_left\",\n\t\t\t\t\t\"parent\": \"body\",\n\t\t\t\t\t\"pivot\": [\n\t\t\t\t\t\t2,\n\t\t\t\t\t\t8,\n\t\t\t\t\t\t0\n\t\t\t\t\t],\n\t\t\t\t\t\"cubes\": [\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"origin\": [\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t-2\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"size\": [\n\t\t\t\t\t\t\t\t4,\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t4\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"uv\": [\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t16\n\t\t\t\t\t\t\t]\n\t\t\t\t\t\t}\n\t\t\t\t\t]\n\t\t\t\t},\n\t\t\t\t{\n\t\t\t\t\t\"name\": \"leg_right\",\n\t\t\t\t\t\"parent\": \"body\",\n\t\t\t\t\t\"pivot\": [\n\t\t\t\t\t\t-2,\n\t\t\t\t\t\t8,\n\t\t\t\t\t\t0\n\t\t\t\t\t],\n\t\t\t\t\t\"cubes\": [\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"origin\": [\n\t\t\t\t\t\t\t\t-4,\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t-2\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"size\": [\n\t\t\t\t\t\t\t\t4,\n\t\t\t\t\t\t\t\t8,\n\t\t\t\t\t\t\t\t4\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"uv\": [\n\t\t\t\t\t\t\t\t0,\n\t\t\t\t\t\t\t\t16\n\t\t\t\t\t\t\t],\n\t\t\t\t\t\t\t\"mirror\": true\n\t\t\t\t\t\t}\n\t\t\t\t\t]\n\t\t\t\t}\n\t\t\t]\n\t\t}\n\t]\n}",
	'assets/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#e8590c"/><path d="M18 40 L32 16 L46 40 Z" fill="#fff"/><circle cx="32" cy="44" r="6" fill="#1c1c1c"/></svg>',
	'empty/nested/': '',
	'node_modules/pkg/index.js': ''
};

class DemoFs {
	files = new Map<string, string>();
	dirs = new Set<string>([DEMO_ROOT]);
	listener: ((folders: string[]) => void) | undefined;

	constructor() {
		for (const [rel, text] of Object.entries(DEMO_FILES)) {
			const path = `${DEMO_ROOT}/${rel}`.replace(/\/$/, '');
			if (rel.endsWith('/')) this.#mkdirs(path);
			else {
				this.#mkdirs(parent(path));
				this.files.set(path, text);
			}
		}
	}

	#mkdirs(path: string) {
		while (path.startsWith(DEMO_ROOT) && !this.dirs.has(path)) {
			this.dirs.add(path);
			path = parent(path);
		}
	}

	#children(dir: string): string[] {
		const all = [...this.dirs, ...this.files.keys()];
		return all.filter((p) => p !== dir && parent(p) === dir);
	}

	#entry(path: string): FsEntry {
		return { name: path.slice(path.lastIndexOf('/') + 1), path, isDir: this.dirs.has(path), isSymlink: false, size: this.files.get(path)?.length ?? 0 };
	}

	#visible(path: string, options: ListOptions): boolean {
		const name = path.slice(path.lastIndexOf('/') + 1);
		if (!options.showHidden && name.startsWith('.')) return false;
		return !(options.exclude ?? []).some((pattern) => pattern === name || (pattern.startsWith('**/') && pattern.slice(3) === name));
	}

	#annotate(entry: FsEntry, options: ListOptions, depth = 0) {
		if (!entry.isDir || depth > 32) return;
		const children = this.#children(entry.path).filter((p) => this.#visible(p, options));
		if (children.length === 0) entry.empty = true;
		else if (children.length === 1) {
			entry.onlyChild = this.#entry(children[0]!);
			this.#annotate(entry.onlyChild, options, depth + 1);
		}
	}

	list(dir: string, options: ListOptions): FsEntry[] {
		if (!this.dirs.has(dir)) throw { kind: 'io', message: `${dir} does not exist` };
		return this.#children(dir)
			.filter((p) => this.#visible(p, options))
			.map((p) => {
				const entry = this.#entry(p);
				if (options.lookahead) this.#annotate(entry, options);
				return entry;
			});
	}

	readText(path: string): string {
		const text = this.files.get(path);
		if (text === undefined) throw { kind: 'io', message: `${path} does not exist` };
		return text;
	}

	listFiles(root: string, options: ListOptions) {
		const files = [...this.files.keys()]
			.filter((p) => p.startsWith(`${root}/`))
			.filter((p) => p.slice(root.length + 1).split('/').every((part, i, parts) => this.#visible(`${root}/${parts.slice(0, i + 1).join('/')}`, options)))
			.map((p) => p.slice(root.length + 1))
			.sort();
		return { files, truncated: false };
	}

	/** Binary demo files are stored as "base64:..." text. */
	readBytes(path: string): ArrayBuffer {
		const text = this.readText(path);
		if (!text.startsWith('base64:')) return new TextEncoder().encode(text).buffer as ArrayBuffer;
		const raw = atob(text.slice(7));
		const bytes = new Uint8Array(raw.length);
		for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
		return bytes.buffer;
	}

	writeBytes(path: string, bytes: Uint8Array) {
		let raw = '';
		for (const b of bytes) raw += String.fromCharCode(b);
		this.writeText(path, `base64:${btoa(raw)}`);
	}

	importBytes(bytes: Uint8Array, name: string, folder: string): string {
		const target = this.stat(`${folder}/${name}`) ? this.copy(`${folder}/${name}`, `${folder}/${name}`) : `${folder}/${name}`;
		this.#mkdirs(folder);
		this.writeBytes(target, bytes);
		return target;
	}

	writeText(path: string, text: string) {
		const existed = this.files.has(path);
		this.files.set(path, text);
		if (!existed) this.#changed(path);
	}

	stat(path: string): FsEntry | null {
		return this.dirs.has(path) || this.files.has(path) ? this.#entry(path) : null;
	}

	#changed(...paths: string[]) {
		const folders = [...new Set(paths.flatMap((p) => [p, parent(p)]))];
		queueMicrotask(() => this.listener?.(folders));
	}

	create(path: string, dir: boolean) {
		if (this.stat(path)) throw { kind: 'invalidArgument', message: `${path} already exists` };
		if (dir) this.#mkdirs(path);
		else {
			this.#mkdirs(parent(path));
			this.files.set(path, '');
		}
		this.#changed(path);
	}

	rename(from: string, to: string) {
		if (this.stat(to) && from.toLowerCase() !== to.toLowerCase()) throw { kind: 'invalidArgument', message: `${to} already exists` };
		const move = (p: string) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
		this.files = new Map([...this.files].map(([p, t]) => [move(p), t]));
		this.dirs = new Set([...this.dirs].map(move));
		this.#mkdirs(parent(to));
		this.#changed(from, to);
	}

	copy(from: string, to: string): string {
		let target = to;
		for (let i = 1; this.stat(target); i++) {
			const dot = to.lastIndexOf('.');
			const hasExt = dot > to.lastIndexOf('/');
			const stem = hasExt ? to.slice(0, dot) : to;
			const ext = hasExt ? to.slice(dot) : '';
			target = `${stem}${i === 1 ? ' copy' : ` copy ${i}`}${ext}`;
		}
		for (const [p, t] of [...this.files]) if (p === from || p.startsWith(`${from}/`)) this.files.set(target + p.slice(from.length), t);
		for (const d of [...this.dirs]) if (d === from || d.startsWith(`${from}/`)) this.dirs.add(target + d.slice(from.length));
		this.#changed(target);
		return target;
	}

	remove(paths: string[]) {
		const gone = (p: string) => paths.some((r) => p === r || p.startsWith(`${r}/`));
		this.files = new Map([...this.files].filter(([p]) => !gone(p)));
		this.dirs = new Set([...this.dirs].filter((d) => !gone(d)));
		this.#changed(...paths);
	}
}

function parent(path: string): string {
	const i = path.lastIndexOf('/');
	return i <= 0 ? path : path.slice(0, i);
}

export const demo = new DemoFs();
