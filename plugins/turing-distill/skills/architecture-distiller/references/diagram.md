# Build a Mermaid flowchart

Call distill_preview with projectId, root, action=record, id, paths, citations and record. Use record.type=architecture, title, unique nodes, directed edges and rationale. Each edge contains from, to and label. Each citation contains the selected relative path and a nonempty one-based line. Node names and labels accept plain letters, numbers, spaces, underscores, dots and dashes.

Map each observed relation to a file and line in rationale. Use [the diagram checks](review.md) before presenting the editable Mermaid source. Leave unconfirmed proposals out of the observed graph.

After exact approval call distill_apply with unchanged fields, previewId, expiresAt and confirm=true. Do not save another design or knowledge record.
