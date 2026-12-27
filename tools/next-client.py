#!/usr/bin/env python3
"""Create a disposable workspace for PsiDE against an initialized Psibase checkout."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

# The standalone project omits the test chain packages and the AI interface.
# Both are build inputs for unrelated functions in the same plugin. The
# deployment and approval APIs come from the initialized workspace below.
TOOLS = "aa4856120b383fa9ed389eef5193d2b5895290dd"


def pinned(platform, build, folder):
    git = ["git", "-C", platform]
    files = subprocess.check_output(
        git + ["ls-tree", "-r", "--name-only", TOOLS, "--", folder], text=True
    ).splitlines()
    if not files:
        sys.exit("Missing kit inputs at " + TOOLS)
    for name in files:
        dest = build / name
        dest.parent.mkdir(exist_ok=True, parents=True)
        dest.write_bytes(subprocess.check_output(git + ["show", TOOLS + ":" + name]))


def link(dest, source):
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.symlink_to(source)


def crate(dest, source):
    dest.mkdir(exist_ok=True, parents=True)
    for file in source.iterdir():
        if file.name == "Cargo.toml":
            shutil.copyfile(file, dest / file.name)
        elif file.name == "src" and source.name == "test-chain":
            # include_bytes! resolves the package kit relative to this source.
            shutil.copytree(file, dest / file.name)
        elif file.name not in {"target", "kit", "dist", "node_modules"}:
            link(dest / file.name, file)


def main(platform, build):
    ide = Path(__file__).resolve().parents[1]
    if build.exists() and any(build.iterdir()):
        sys.exit("Use a fresh build directory")
    if subprocess.run(["git", "-C", platform, "cat-file", "-e", TOOLS]).returncode:
        sys.exit("Fetch the test kit in the platform repository first. Run\n"
                 "git fetch https://github.com/gofractally/psibase.git " + TOOLS)
    user = build / "packages/user"
    user.mkdir(parents=True)
    pinned(platform, build, "packages/user/Ai/client-plugin/api")
    pinned(platform, build, "packages/user/PsiDE/test-chain/kit")
    for name in ["rust", "external"]:
        link(build / name, platform / name)
    for name in ["client-plugin", "test-chain"]:
        crate(user / "PsiDE" / name, ide / name)
    for name in ["templates", "starter_names.rs"]:
        link(user / "PsiDE" / name, ide / name)
    for name in ["git", "github"]:
        crate(user / name.title() / "client-plugin/api",
              platform / "standalone" / name / "client-plugin/api")
    crate(user / "Tickets/core", platform / "standalone/tickets/core")
    for name in ["shared", "client"]:
        link(user / "Tickets" / name, platform / "standalone/tickets" / name)
    packages = platform / "packages/user"
    for name in ["AppStore", "Ipfs", "user-workspace-hack"]:
        link(user / name, packages / name)
    link(build / "packages/system", platform / "packages/system")

    # Rebase only the copied manifests. Linked platform sources and manifests
    # stay in their owning workspace and their lockfiles remain untouched.
    members = ["PsiDE/client-plugin", "PsiDE/test-chain", "Ai/client-plugin/api",
               "Git/client-plugin/api", "Github/client-plugin/api", "Tickets/core"]
    for member in members:
        path = user / member / "Cargo.toml"

        def absolute(match):
            target = (path.parent / match.group(1)).resolve()
            return "path = " + json.dumps(str(target))

        path.write_text(re.sub(r'path\s*=\s*"([^"]+)"', absolute, path.read_text()))
    manifest = (packages / "Cargo.toml").read_text()
    manifest = manifest.split("[workspace.package]")[1].split("[profile.")[0]
    for name in ["external", "rust"]:
        manifest = manifest.replace("../../" + name + "/", str(platform / name) + "/")
    manifest = manifest.replace('"user-workspace-hack"', json.dumps(str(packages / "user-workspace-hack")))
    (user / "Cargo.toml").write_text(
        '[workspace]\nresolver="2"\nmembers=' + json.dumps(members)
        + '\n[workspace.package]' + manifest
    )
    shutil.copyfile(packages / "Cargo.lock", user / "Cargo.lock")
    print(user / "PsiDE/client-plugin/Cargo.toml")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: next-client.py PSIBASE EMPTY_DIRECTORY")
    main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
