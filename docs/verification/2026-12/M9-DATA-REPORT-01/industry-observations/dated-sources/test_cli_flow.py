"""CSV command-line exercise; entire source and all version labels here are synthetic."""
import csv, hashlib, json, subprocess, sys, tempfile, unittest
from pathlib import Path
from synthetic_helpers import fake_manifest
from test_member_export import fixture, DAYS, TARGET


class CsvFlow(unittest.TestCase):
    def test_file_and_page_attestation_required_and_mismatches_do_not_report_membership(self):
        ma,a=fixture(DAYS[0],[TARGET],['000002.SZ']); mb,b=fixture(DAYS[1],['000001.SZ'],[TARGET]); ma+=mb; a+=b
        with tempfile.TemporaryDirectory() as tmp:
            src=Path(tmp); cat=src/'index.csv'; mem=src/'members.csv'; proof=src/'provider-proof.json'
            def store(p,rows):
                with p.open('w',encoding='utf-8-sig',newline='') as f:
                    writer=csv.DictWriter(f,fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)
                return hashlib.sha256(p.read_bytes()).hexdigest()
            manifest=fake_manifest(ma,a); manifest['indexCsvSha256']=store(cat,ma); manifest['membersCsvSha256']=store(mem,a)
            def run(provided):
                cmd=[sys.executable,'-B',str(Path(__file__).with_name('member_export.py')),'--index',str(cat),'--members',str(mem)]
                result=subprocess.run(cmd+(['--manifest',str(proof)] if provided else []),capture_output=True,check=True); return json.loads(result.stdout)
            unknown=run(False); self.assertEqual({'unknown':32},unknown['counts']); self.assertFalse(unknown['sourceAttestation']['provided'])
            proof.write_text(json.dumps(manifest),encoding='utf-8'); out=run(True); self.assertEqual({'old_only':1,'new_only':1,'unknown':30},out['counts']); self.assertFalse(out['usableOnHistoricalBars']); self.assertEqual(1,len(out['adjacentOldToNew'])); self.assertTrue(out['sourceAttestation']['csvHashesMatch'])
            a[-1]=dict(a[-1],con_code='000003.SZ'); updated_hash=store(mem,a); bad=run(True); self.assertFalse(bad['sourceAttestation']['csvHashesMatch']); self.assertEqual({'unknown':32},bad['counts'])
            manifest['membersCsvSha256']=updated_hash; proof.write_text(json.dumps(manifest),encoding='utf-8'); bad=run(True); self.assertTrue(bad['sourceAttestation']['csvHashesMatch']); self.assertEqual('unknown',bad['sessions'][1]['state']); self.assertEqual([],bad['adjacentOldToNew'])
