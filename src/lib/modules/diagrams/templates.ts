/** Starting points for Mermaid diagrams. */
export const TEMPLATES: { id: string; label: string; text: string }[] = [
	{ id: 'flowchart', label: 'Flowchart', text: 'flowchart TD\n    A[Start] --> B{Is it ready?}\n    B -->|Yes| C[Publish]\n    B -->|No| D[Improve]\n    D --> B\n' },
	{ id: 'sequence', label: 'Sequence', text: 'sequenceDiagram\n    participant App\n    participant Server\n    App->>Server: Ask for data\n    Server-->>App: Send data\n    Note over App: Shows it\n' },
	{ id: 'class', label: 'Classes', text: 'classDiagram\n    Shape <|-- Circle\n    Shape <|-- Square\n    class Shape {\n        +String colour\n        +area() number\n    }\n' },
	{ id: 'state', label: 'States', text: 'stateDiagram-v2\n    [*] --> Draft\n    Draft --> Review\n    Review --> Draft: changes\n    Review --> Done\n    Done --> [*]\n' },
	{ id: 'er', label: 'Database', text: 'erDiagram\n    CUSTOMER ||--o{ ORDER : places\n    ORDER ||--|{ ITEM : contains\n    CUSTOMER {\n        int id\n        string name\n    }\n' },
	{ id: 'gantt', label: 'Planning', text: 'gantt\n    title Planning\n    dateFormat YYYY-MM-DD\n    section Build\n    Design    :a, 2026-01-05, 5d\n    Make      :b, after a, 10d\n    section Check\n    Test      :after b, 4d\n' },
	{ id: 'mindmap', label: 'Mind Map', text: 'mindmap\n  root((Idea))\n    Why\n      Reason\n    How\n      Step one\n      Step two\n' },
	{ id: 'timeline', label: 'Timeline', text: 'timeline\n    title History\n    2024 : First idea\n    2025 : First version : Users\n    2026 : Next version\n' },
	{ id: 'pie', label: 'Pie Chart', text: 'pie title Time spent\n    "Building" : 60\n    "Testing" : 25\n    "Writing" : 15\n' }
];
