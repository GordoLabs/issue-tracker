fn main() {
    vias_agent::run(&vias_agent::App {
        command: "issues",
        name: "issue-tracker",
        title: "issue tracker",
        env_prefix: "ISSUES",
        version: env!("CARGO_PKG_VERSION"),
        default_url: "http://localhost:8080",
        instructions: include_str!("../instructions.md"),
        operations: vias_agent::operations!(),
        skills: vias_agent::skills!(),
    })
}
