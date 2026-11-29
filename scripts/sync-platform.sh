#!/bin/sh
# Puts the platform (check CLI, skills, Core personas and decision records) in
# .platform/ at the tag pinned in platform.json. Run it after cloning and after
# changing the tag:
#
#   pnpm platform
#
# PLATFORM_REPOSITORY overrides the repository URL, for a fork or an SSH clone.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
field() { sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" "$root/platform.json"; }
repository="${PLATFORM_REPOSITORY:-$(field repository)}"
tag=$(field tag)
target="$root/.platform"

if [ -d "$target/.git" ]; then
	git -C "$target" fetch --quiet --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
else
	rm -rf "$target"
	git init --quiet "$target"
	git -C "$target" remote add origin "$repository"
	git -C "$target" fetch --quiet --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
fi
git -C "$target" -c advice.detachedHead=false checkout --quiet --force "$tag"
echo "platform $tag in .platform/"
