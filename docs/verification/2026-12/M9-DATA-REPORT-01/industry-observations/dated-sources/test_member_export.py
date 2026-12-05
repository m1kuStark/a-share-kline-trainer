"""Offline acceptance examples for a future licensed full-list export; all rows are synthetic."""
import unittest
from member_export import load_csv
from synthetic_helpers import classify, inspect_window, fake_manifest, TAXONOMY, DATE_BASIS
from pathlib import Path
from tempfile import TemporaryDirectory

DAYS = ['20261016', '20261019', '20261020', '20261021']
OLD, NEW = '880422.TDX', '880493.TDX'
TARGET = '301313.SZ'


def fixture(day, old, new):
    meta, members = [], []
    for key, name, codes in [(OLD, '文教休闲', old), (NEW, '软件服务', new)]:
        meta.append(dict(ts_code=key, name=name, idx_type='行业板块', idx_count=str(len(codes)), trade_date=day))
        members.extend(dict(ts_code=key, trade_date=day, con_code=c) for c in codes)
    return meta, members


class ExportCases(unittest.TestCase):
    def test_adjacent_switch_including_weekend_is_research_only(self):
        a, b = fixture(DAYS[0], [TARGET], ['000002.SZ'])
        c, d = fixture(DAYS[1], ['000001.SZ'], [TARGET])
        out = inspect_window(DAYS, a+c, b+d)
        self.assertEqual(['old_only', 'new_only', 'unknown', 'unknown'], [r['state'] for r in out['sessions']])
        self.assertEqual([{'lastOldSession': DAYS[0], 'firstNewSession': DAYS[1], 'previousSession': None, 'nextSession': DAYS[2]}], out['adjacentOldToNew'])
        self.assertFalse(out['usableOnHistoricalBars']); self.assertIsNone(out['effectiveFrom']); self.assertIsNone(out['firstPublishedAt'])

    def test_no_interpolation_across_missing_session(self):
        a, b = fixture(DAYS[0], [TARGET], ['000002.SZ']); c, d = fixture(DAYS[2], ['000001.SZ'], [TARGET])
        out = inspect_window(DAYS, a+c, b+d)
        self.assertEqual([], out['adjacentOldToNew']); self.assertEqual('unknown', out['sessions'][1]['state'])

    def test_no_rows_or_partial_lists_are_not_exclusion(self):
        a, b = fixture(DAYS[0], [TARGET], ['000002.SZ'])
        self.assertEqual('unknown', classify(DAYS[0], a, [])['state'])
        r = classify(DAYS[0], a, b[:1]); self.assertEqual('unknown', r['state']); self.assertEqual('incomplete_members', r['boards'][NEW]['reason'])
        a[1]['idx_count'] = '0'
        self.assertEqual('unknown', classify(DAYS[0], a, b[:1])['state'])

    def test_both_hits_are_conflict_even_when_one_list_is_partial(self):
        a, b = fixture(DAYS[0], [TARGET], [TARGET, '000002.SZ'])
        self.assertEqual('conflict', classify(DAYS[0], a, b[:-1])['state'])

    def test_classification_identity_and_market_suffix(self):
        a, b = fixture(DAYS[0], ['301313.SH'], ['000002.SZ'])
        self.assertEqual('neither_in_complete_pair', classify(DAYS[0], a, b)['state'])
        for key, value in [('name','数字媒体'), ('idx_type','概念板块')]:
            bad=[dict(a[0], **{key:value}), a[1]]
            self.assertEqual('unknown', classify(DAYS[0], bad, b)['state'])
        wrong_day = [dict(x,trade_date=DAYS[1]) for x in b]
        self.assertEqual('unknown', classify(DAYS[0], a, wrong_day)['state'])

    def test_duplicates_malformed_codes_counts_or_calendar_do_not_pass(self):
        a,b=fixture(DAYS[0], [TARGET], ['000002.SZ'])
        for cat, rows in [(a+[a[0]],b),(a,b+b[:1]),(a,[dict(b[0],con_code='301313'),b[1]]),([dict(a[0],idx_count='-1'),a[1]],b)]:
            self.assertEqual('unknown', classify(DAYS[0],cat,rows)['state'])
        with self.assertRaises(ValueError): inspect_window(list(reversed(DAYS)),a,b)

    def test_unattested_or_spliced_version_pages_cannot_create_exclusive_membership(self):
        ma, a = fixture(DAYS[0], [TARGET], [TARGET]); mb, b = fixture(DAYS[0], ['000001.SZ'], ['000002.SZ'])
        mix=[a[0],b[1]]; cat=[ma[0],mb[1]]
        pa,pb=fake_manifest(ma,a,'A'),fake_manifest(mb,b,'B')
        import copy
        spliced=copy.deepcopy(pa); spliced['pages'][1]=pb['pages'][1]
        for proof in (None,{},pa,spliced):
            self.assertEqual('unknown',classify(DAYS[0],cat,mix,proof)['state'])
        self.assertEqual('conflict',classify(DAYS[0],ma,a,pa)['state'])
        self.assertEqual('neither_in_complete_pair',classify(DAYS[0],mb,b,pb)['state'])

    def test_wrong_source_taxonomy_native_date_or_board_are_not_accepted(self):
        ma,rows=fixture(DAYS[0],[TARGET],['000002.SZ']); import copy
        for key,bad in [('nativeTradeDate',DAYS[2]),('nativeBoard','881376.TDX'),('taxonomy','TDX-research/type12/X'),('dateBasis','query_date'),('population','target_only')]:
            proof=fake_manifest(ma,rows); proof['pages'][0][key]=bad
            self.assertEqual('unknown',classify(DAYS[0],ma,rows,proof)['state'])
        for col,value in [('taxonomy','X'),('nativeTradeDate',DAYS[2]),('sourceVersion','B'),('nativeBoard','881376.TDX')]:
            modified=[dict(rows[0],**{col:value}),rows[1]]
            self.assertEqual('unknown',classify(DAYS[0],ma,modified)['state'])

    def test_exchange_calendar_rejects_omitted_middle_without_reporting_adjacency(self):
        ma,a=fixture(DAYS[0],[TARGET],['000002.SZ']); mb,b=fixture(DAYS[2],['000001.SZ'],[TARGET])
        with self.assertRaises(ValueError): inspect_window([DAYS[0],DAYS[2]],ma+mb,a+b)

    def test_double_positive_survives_unrelated_duplicate_or_unknown_board_count(self):
        ma,a=fixture(DAYS[0],[TARGET,'000001.SZ'],[TARGET]);
        for cat,rows in [(ma,a+[a[1]]),([dict(ma[0],idx_count=''),ma[1]],a)]:
            out=classify(DAYS[0],cat,rows)
            self.assertEqual('conflict',out['state']); self.assertTrue(out['boards'][OLD]['reason'])

    def test_csv_requires_fields_and_digest_of_original_bytes(self):
        import hashlib
        with TemporaryDirectory() as root:
            p=Path(root)/'list.csv'; p.write_bytes('trade_date,ts_code,con_code\r\n20261016,880422.TDX,301313.SZ\r\n'.encode('utf-8-sig'))
            rows,digest=load_csv(p, ('trade_date','ts_code','con_code'))
            self.assertEqual(TARGET, rows[0]['con_code']); self.assertEqual(hashlib.sha256(p.read_bytes()).hexdigest(), digest)
            with self.assertRaises(ValueError): load_csv(p, ('idx_count',))


if __name__ == '__main__':
    unittest.main(verbosity=2)
