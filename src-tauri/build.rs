fn main() {
    // The Node.js extension host is bundled by `bun run build:node-host`, which `bun run dev`
    // and `bun run build` run first. A plain `cargo build` gets a stub that reports this.
    let host = std::path::Path::new("resources/vscode-node-host.cjs");
    if !host.exists() {
        std::fs::create_dir_all("resources").expect("resources folder");
        std::fs::write(host, "// Not built: run `bun run build:node-host`.\n").expect("node host stub");
    }
    println!("cargo:rerun-if-changed=resources/vscode-node-host.cjs");
    tauri_build::build()
}
