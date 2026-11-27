"""Repack the verified libxml2 archive without eight WAP test artifacts."""

import argparse
import hashlib
import tarfile
from pathlib import Path


UPSTREAM_SHA256 = "98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821"
EXCLUDED_PATHS = {
    "libxml2-2.15.4/test/wap.xml",
    "libxml2-2.15.4/result/noent/wap.xml",
    "libxml2-2.15.4/result/noent/wap.xml.sax2",
    "libxml2-2.15.4/result/wap.xml",
    "libxml2-2.15.4/result/wap.xml.rde",
    "libxml2-2.15.4/result/wap.xml.rdr",
    "libxml2-2.15.4/result/wap.xml.sax",
    "libxml2-2.15.4/result/wap.xml.sax2",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.upstream.read_bytes()).hexdigest() != UPSTREAM_SHA256:
        parser.error("the source SHA-256 does not match the libxml2 2.15.4 release")

    with tarfile.open(args.upstream, "r:xz") as upstream:
        members = upstream.getmembers()
        if not EXCLUDED_PATHS.issubset(member.name for member in members):
            parser.error("the verified archive is missing expected WAP test files")

        with args.output.open("xb") as output:
            with tarfile.open(fileobj=output, mode="w:xz", preset=6) as archive:
                for member in members:
                    if member.name in EXCLUDED_PATHS:
                        continue
                    if member.isfile():
                        with upstream.extractfile(member) as contents:
                            archive.addfile(member, contents)
                    else:
                        archive.addfile(member)

    print(hashlib.sha256(args.output.read_bytes()).hexdigest(), args.output)


if __name__ == "__main__":
    main()
