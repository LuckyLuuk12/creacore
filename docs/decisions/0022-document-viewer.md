# 0022: Document viewer for PDF and Office files

**Context.** PDFs and Word, Excel or PowerPoint files had no viewer and
opened as text.

**Decision.**
- A `documents` module registers two editor types: `documents.pdf` for
  PDFs and `documents.office` for doc, docx, odt, rtf, xls, xlsx, ods, ppt,
  pptx and odp. Both use the same viewer.
- PDFs are rendered with PDF.js (`pdfjs-dist`). Its worker is a separate
  file, allowed by the CSP's `worker-src 'self'`. Pages render lazily as
  they scroll into view, at the screen's pixel density, with a text layer
  for selecting and copying. The toolbar has page navigation, zoom steps,
  Fit Width (default) and Fit Page; Ctrl+wheel and Ctrl+= / Ctrl+- zoom.
- Office files are converted to PDF by LibreOffice (`office_preview`,
  through the converter's `soffice` handler) into a cache in the temp
  folder, keyed by path, size and modification time. Without LibreOffice
  the viewer explains how to get it.
- **Open in Default App** (`open_in_default_app`, explorer and tab context
  menus, and the viewer's toolbar) hands any file to the program the
  system associates with it. Editing PDFs and Office files stays there.
- File bytes come from `file_read_bytes`, a raw binary response.

**Consequences.**
- Office previews look like LibreOffice's PDF export, not like the
  original application.
- PDF annotation, forms and editing are not supported yet.
