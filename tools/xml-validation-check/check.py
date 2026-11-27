"""Run the actual XML child process; all inputs belong to this temporary fixture."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
from worker_status import assert_exited

executable = pathlib.Path(sys.argv[1]).resolve()
passed = 0


def check(label, text, mode="syntax", valid=True, code=None, **options):
    global passed
    request = {"text": text, "mode": mode, **options}
    result = subprocess.run([str(executable)], input=json.dumps(request, ensure_ascii=False),
                            text=True, capture_output=True, timeout=15, check=True)
    output = json.loads(result.stdout)
    assert output["valid"] is valid, (label, output)
    if code:
        assert output["errorCode"] == code, (label, output)
    assert len(output["issues"]) <= 100, (label, output)
    assert len(result.stdout.encode()) <= 256 * 1024, (label, "output size")
    child_pids = [int(line.split(":", 1)[1]) for line in result.stderr.splitlines() if line.startswith("xml-child-pid:")]
    if "cancelAfterMs" in options or options.get("stopWorkerOnSpawn"):
        assert child_pids, (label, "check did not spawn an actual child")
    for pid in child_pids:
        assert_exited(label, pid)
    passed += 1
    return output


with tempfile.TemporaryDirectory(prefix="notepad-xml-check-") as temporary:
    root = pathlib.Path(temporary).resolve()
    rules = root / "规则 with spaces"
    rules.mkdir()
    dtd = rules / "main.dtd"
    dtd.write_text("<!ELEMENT root (item+)>\n<!ELEMENT item (#PCDATA)>\n", encoding="utf-8")
    good = "<root><item>中文 &amp; café</item></root>"
    check("UTF-8 syntax", good)
    check("editor Unicode overrides old encoding declaration", '<?xml version="1.0" encoding="Shift_JIS"?>' + good)
    check("broken syntax", "<root>\n<item></root>", valid=False)
    check("syntax does not load declared external DTD", '<!DOCTYPE root SYSTEM "missing.dtd"><root/>')
    check("internal DTD validates", '<!DOCTYPE root [<!ELEMENT root (#PCDATA)>]><root>ok</root>', "declaredDTD")
    check("internal DTD rejects undeclared child", '<!DOCTYPE root [<!ELEMENT root EMPTY>]><root><item/></root>',
          "declaredDTD", valid=False)
    check("declared mode requires DTD", "<root/>", "declaredDTD", valid=False)
    check("standalone DTD", good, "dtd", rulePath=str(dtd))
    check("standalone DTD content model rejects empty root", "<root/>", "dtd", valid=False, rulePath=str(dtd))
    check("missing standalone rule", good, "dtd", valid=False, code="choose_rule")
    check("authorized relative declared DTD", '<!DOCTYPE root SYSTEM "main.dtd">' + good,
          "declaredDTD", basePath=str(rules))
    check("network reference is refused", '<!DOCTYPE root SYSTEM "https://example.invalid/rule.dtd"><root/>',
          "declaredDTD", valid=False)

    parts = rules / "parts.dtd"
    parts.write_text("<!ELEMENT root EMPTY>\n", encoding="utf-8")
    dtd.write_text('<!ENTITY % parts SYSTEM "parts.dtd">\n%parts;\n', encoding="utf-8")
    denied = check("selected file does not authorize its parent", "<root/>", "dtd", valid=False, rulePath=str(dtd))
    assert denied["unreadableResources"], denied
    check("authorized DTD parameter entity", "<root/>", "dtd", rulePath=str(dtd), directoryPaths=[str(rules)])
    parts.write_text('<!ENTITY % outside SYSTEM "../outside.dtd">\n%outside;\n', encoding="utf-8")
    outside = root / "outside.dtd"
    outside.write_text("<!ELEMENT root EMPTY>\n", encoding="utf-8")
    check("relative traversal cannot leave granted directory", "<root/>", "dtd", valid=False,
          rulePath=str(dtd), directoryPaths=[str(rules)])
    check("additional explicit grant permits relative reference", "<root/>", "dtd", rulePath=str(dtd),
          directoryPaths=[str(rules), str(root)])

    xsd = rules / "main.xsd"
    xsd.write_text('''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
      <xs:include schemaLocation="part%20rule.xsd"/>
      <xs:element name="root" type="value"/>
    </xs:schema>''', encoding="utf-8")
    part = rules / "part rule.xsd"
    part.write_text('''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
      <xs:simpleType name="value"><xs:restriction base="xs:integer">
        <xs:minInclusive value="3"/>
      </xs:restriction></xs:simpleType>
    </xs:schema>''', encoding="utf-8")
    check("XSD include requires grant", "<root>5</root>", "xsd", valid=False, rulePath=str(xsd))
    check("XSD relative percent-encoded include and restriction", "<root>5</root>", "xsd",
          rulePath=str(xsd), directoryPaths=[str(rules)])
    check("full XSD value restriction rejects invalid value", "<root>2</root>", "xsd", valid=False,
          rulePath=str(xsd), directoryPaths=[str(rules)])
    broken = rules / "broken.xsd"
    broken.write_text('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><broken/></xs:schema>', encoding="utf-8")
    diagnostics = check("rule diagnostics cannot locate editor text", good, "xsd", valid=False, rulePath=str(broken))
    assert diagnostics["issues"] and all(not issue["isDocument"] for issue in diagnostics["issues"]), diagnostics

    encoded = rules / "latin.dtd"
    encoded.write_bytes(b'<?xml version="1.0" encoding="ISO-8859-1"?>\n<!ELEMENT root (#PCDATA)>\n<!-- caf\xe9 -->')
    check("rule decoder respects its declared encoding", "<root>café</root>", "dtd", rulePath=str(encoded))
    big = rules / "large.dtd"
    big.write_bytes(b" " * (5 * 1024 * 1024 + 1))
    check("selected top rule has five MiB limit", "<root/>", "dtd", valid=False, code="rule_too_large", rulePath=str(big))
    check("document UTF-8 byte limit", "中文" * (16 * 1024 * 1024 // 6 + 1), valid=False, code="too_large")
    check("actual worker cancellation", "<root>" + "<item/>" * 500000 + "</root>", valid=False,
          code="cancelled", cancelAfterMs=5)
    if os.name == "posix":
        check("actual spawned worker reaches ten-second deadline", "<root/>", valid=False,
              code="timeout", stopWorkerOnSpawn=True)
    assert parts.read_text(encoding="utf-8").startswith("<!ENTITY"), "Validation changed a rule"
    assert part.read_text(encoding="utf-8").startswith("<xs:schema"), "Validation changed a schema"

print(json.dumps({"passed": passed, "failed": 0, "engine": "actual dedicated child", "fixturesRemoved": True}))
