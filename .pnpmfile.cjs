// openapi-typescript 7 prints types with the TypeScript 5 compiler API, which
// TypeScript 7 no longer ships. It asks for TypeScript as a peer, which would
// resolve to this package's TypeScript 7, so it gets its own older compiler.
module.exports = {
	hooks: {
		readPackage(pkg) {
			if (pkg.name === "openapi-typescript") {
				delete pkg.peerDependencies?.typescript;
				pkg.dependencies = { ...pkg.dependencies, typescript: "5.9.3" };
			}
			return pkg;
		},
	},
};
