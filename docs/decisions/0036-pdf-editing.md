# 0036: PDF editing with editable objects kept in the file

**Context.** The documents module only showed PDFs. Users want to change
them: add and change text, put in images, draw, add shapes, fill in and
add form fields, and rearrange pages. A PDF has no notion of "objects
you can move later", so edits drawn into a page are normally final.

**Decision.**
- PDF.js keeps showing the pages (canvas, text layer, and a form layer
  for fields and links). pdf-lib writes the file. A native command
  `file_write_bytes` writes the result atomically.
- Edits are objects (text, image, rectangle, ellipse, freehand,
  highlighter, line, arrow, cover box, text field, checkbox) in the
  page's unrotated space, shown on an overlay above each page and kept
  apart from the PDF until saving. Every change is an undo step.
- Saving draws the objects into the page content with pdf-lib standard
  fonts. Each page also keeps, under private keys, the objects as JSON
  (`/CreaCoreEdits`), the original content (`/CreaCoreContents`) and the
  content as written (`/CreaCoreDrawn`). On reopening, when the content
  still matches what CreaCore wrote, the original content comes back
  and the objects are editable again. When another program changed the
  page, the drawing simply stays part of it. Other readers see a normal
  PDF.
- New text fields and checkboxes become real AcroForm fields when saved;
  after that they are filled like any other field. Values typed into
  existing fields go through PDF.js `annotationStorage` and are written
  with `saveDocument()`.
- Page actions (rotate, move, insert blank, duplicate, delete, insert
  pages from another PDF) rewrite the base PDF with pdf-lib and reload
  it; they are undo steps too. Pages carry stable ids so objects follow
  their page.
- "Edit page text" places a white-backed text box with the clicked
  line's text over that line. Office files stay view only.

**Consequences.**
- Only the 14 standard fonts; characters they cannot encode are written
  as "?". Edited text is measured with the same font metrics, so lines
  wrap the same in the editor and in the file.
- Covering and editing page text hide content but do not remove it: the
  old text can still be copied or extracted. This is not redaction.
- Encrypted PDFs open view only.
