#!/usr/bin/env python3
"""Start the Node phone game. Craft Anything launches this file."""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "server.js")


def main():
    if not os.path.isfile(SERVER):
        sys.stderr.write("找不到网页服务。\n")
        return 1
    return subprocess.call(["node", SERVER, *sys.argv[1:]], cwd=HERE)


if __name__ == "__main__":
    raise SystemExit(main())
