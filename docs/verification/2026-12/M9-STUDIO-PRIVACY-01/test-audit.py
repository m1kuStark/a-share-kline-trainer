"""Controls for report verification. Only public strings and throwaway output files."""
import base64, html, importlib.util, io, json, secrets, tempfile, unittest, zipfile
from pathlib import Path

spec = importlib.util.spec_from_file_location('audit', Path(__file__).with_name('audit-run.py'))
audit = importlib.util.module_from_spec(spec); spec.loader.exec_module(audit)

class ReportControls(unittest.TestCase):
    def test_text_in_rotated_log_and_nested_encoded_report_is_detected(self):
        with tempfile.TemporaryDirectory() as temp:
            art = Path(temp)/'artifacts'; logs = Path(temp)/'logs'; art.mkdir(); logs.mkdir()
            mark = '公開<&>' + secrets.token_hex(32)
            z = io.BytesIO()
            with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as f:
                f.writestr('r.json', html.escape(json.dumps({'x':mark}, ensure_ascii=True)))
            (art/'index.html').write_bytes(b'data:application/zip;base64,'+base64.b64encode(z.getvalue()))
            (logs/'operations.log.1').write_text(mark,encoding='utf-16le')
            self.assertEqual(audit.scan([art,logs], [mark])['matchingPaths'], ['artifacts/index.html','logs/operations.log.1'])
            self.assertEqual(audit.scan([art,logs], [secrets.token_hex(32)])['matchingPaths'], [])

    def test_a_trace_or_failure_dom_listed_but_not_on_disk_is_not_evidence(self):
        with tempfile.TemporaryDirectory() as temp:
            art=Path(temp)/'artifacts'; dest=art/'test-results'/'case'; dest.mkdir(parents=True)
            trace=dest/'trace.zip'; dom=dest/'error-context.md'
            def attachment(name,p): return {'name':name,'path':str(p)}
            runs=[('probe','unexpected',[{'attachments':[attachment('trace',trace),attachment('error-context',dom)]}])]
            self.assertFalse(audit.required_attachments('failure',art,runs))
            with zipfile.ZipFile(trace,'w') as f: f.writestr('test.trace','{}')
            self.assertTrue(audit.required_attachments('synthetic',art,runs))
            self.assertFalse(audit.required_attachments('failure',art,runs))
            dom.write_text('neutral error context',encoding='utf8')
            self.assertTrue(audit.required_attachments('failure',art,runs))

if __name__=='__main__': unittest.main()
