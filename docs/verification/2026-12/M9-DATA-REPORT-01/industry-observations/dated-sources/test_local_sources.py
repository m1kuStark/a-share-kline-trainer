"""In-memory mutations of named read-only inputs, using only synthetic rows and endpoints."""
import hashlib, io, json, struct, unittest
from datetime import date,timedelta
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile
from local_sources import audit

SHA=lambda b:hashlib.sha256(b).hexdigest()
J=lambda data:json.dumps(data,ensure_ascii=False).encode('utf-8')


def run_mock(*, duplicate=False, old='880422', omit_day=False, extra=False, double_md=False, double_csv=False, old_clock='2026-10-18T14:44:43+08:00', new_clock='2026-12-01T23:26:57+08:00'):
    codes=['文教休闲|880422|2|1|1|T0603','软件服务|880493|2|1|1|T1205']
    codes += [f'行业{i}|880{500+i}|2|1|1|T{8000+i}' for i in range(54)]
    full_catalog=codes+(['坏映射|880422|2|1|1|T1205'] if duplicate else [])+['数字媒体|881376|12|1|0|X4304']
    # The last duplicate reselects the right value, hiding the contradiction in a last-row-wins dictionary.
    if duplicate: full_catalog.append(codes[1])
    cat='\n'.join(full_catalog).encode('gb18030'); mem=b'0|301313|T1205\n0|000001|T0603'
    stat='\n'.join('|'.join(['0',sym,'20261130']+['0']*10+['881376']) for sym in ('301313','000001')).encode('ascii')
    saved=io.BytesIO()
    with ZipFile(saved,'w') as z:
        z.writestr('tdxzs3.cfg',cat); z.writestr('tdxstat2.cfg',stat)
        if extra: z.writestr('other.csv','20261116,301313.SZ,880422,2')
    md=('# 板块排行 · 2026-10-16\n- 生成时间：2026-10-18 14:44:43（工具：tdx_sector_rank）\n- 行业分类：通达信 56 行业（本地 tdxhy.cfg）\n'+
        '\n'.join(f'| {i} | {x.split("|")[0]} `880:{x.split("|")[1]}` | 1 | 3 | 30% | '+('凡拓数创(+1%) |' if i==0 or (double_md and i==1) else '测试 |') for i,x in enumerate(codes))).encode('utf-8')
    csv=('级别,代码,名称,市场,行业\n周线,sz301313,凡拓数创,SZ,文教休闲\n'+('日线,sz301313,凡拓数创,SZ,软件服务\n' if double_csv else '')).encode('utf-8'); exchange='A股代码,A股简称,所属行业\n301313,凡拓数创,I 信息技术\n'.encode('utf-8')
    d=date(2026,10,16); days=[]
    while d<=date(2026,11,30):
        if d.weekday()<5 and not (omit_day and d==date(2026,10,19)): days.append(int(d.strftime('%Y%m%d')))
        d+=timedelta(days=1)
    bars=b''.join(struct.pack('<8I',k,*([0]*7)) for k in days)
    obs={'rankGeneratedAt':old_clock,'catalogObservedAt':new_clock,'rankMarketDate':'2026-10-16','files':{'tdxzs3.cfg':SHA(cat),'tdxhy.cfg':SHA(mem),'rank_md':SHA(md),'rank_csv':SHA(csv)},'differencesBetweenObservations':[{'symbol':'sz301313','name':'凡拓数创','old':{'name':'文教休闲','index':old},'current':{'name':'软件服务','index':'880493','root':'T1205'},'effectiveFrom':None,'publishedAt':None}]}
    m={'snapshot_date':'2026-11-16','raw_tables':{'sz_name_code':{'sha256':SHA(exchange),'fetched_at':'2026-11-16T10:00:00+08:00','source_urls':[]}}}
    qs={'membership':{'sha256':'a'*64},'directory':{'sha256':SHA(cat)}}; info={k:None for k in ('kind','sourceDate','visibleLastDate','adjustmentBaseDate','daySha256','actionFile','note')}; info['sourceDate']='2026-11-02'
    files={'tdxzs3.cfg':cat,'tdxhy.cfg':mem,'tdxstat2.cfg':stat,'zhb.zip':saved.getvalue(),'source.json':J(obs),'sz_name_code.csv':exchange,
           'current_universe.manifest.json':J(m),'qs002-sectors-evidence.json':J(qs),'inputs.json':J({'instruments':[{'name':'凡拓数创','symbol':'sz301313','source':info}]}),
           'sz399001.day':bars,'sz301313.day':bars,'板块倍量阳线排行_日周_20261016.md':md,'倍量阳线股票明细_日周_20261016.csv':csv}
    with patch.object(Path,'read_bytes',lambda p: files[p.name]),patch.object(Path,'iterdir',lambda p:iter([])),patch.object(Path,'is_file',lambda p:False):
        return audit(Path('fixture-workspace'),Path('fixture-tdx'))


class SourceScopeCases(unittest.TestCase):
    def test_unparsed_zip_member_is_not_reported_as_no_evidence(self):
        res=run_mock(extra=True)
        self.assertNotIn('qualifiedDatedOrdinaryMemberRowsInTheseInputs',res)
        self.assertIn('other.csv',res['nov30DifferentTaxonomy']['zip']['entriesNotParsed'])

    def test_conflicting_T_mapping_is_not_overwritten(self):
        with self.assertRaises(ValueError): run_mock(duplicate=True)

    def test_old_observation_requires_its_own_rank_archive(self):
        with self.assertRaises(ValueError): run_mock(old='881376')

    def test_if_both_price_files_lack_same_trading_day_it_is_not_adjacency_proof(self):
        with self.assertRaises(ValueError): run_mock(omit_day=True)

    def test_real_shape_positive_control_with_two_verified_observations_only(self):
        report=run_mock(); self.assertEqual(['880422','880493'],[x['index'] for x in report['recordedEndpointObservations']]); self.assertFalse(report['usableOnHistoricalBars'])

    def test_old_md_positive_in_second_board_blocks_exclusive_endpoint(self):
        with self.assertRaises(ValueError): run_mock(double_md=True)

    def test_old_csv_all_scales_must_agree_even_if_weekly_row_does(self):
        with self.assertRaises(ValueError): run_mock(double_csv=True)

    def test_old_stamp_offset_cannot_be_silently_discarded(self):
        with self.assertRaises(ValueError): run_mock(old_clock='2026-10-18T14:44:43+00:00')

    def test_equivalent_utc_observation_is_normalized_to_shanghai(self):
        try: result=run_mock(old_clock='2026-10-18T06:44:43+00:00',new_clock='2026-12-01T15:26:57+00:00')
        except ValueError as e: self.fail('equivalent UTC instant wrongly rejected: '+str(e))
        self.assertEqual(['2026-10-18T14:44:43+08:00','2026-12-01T23:26:57+08:00'],[r['observedAt'] for r in result['recordedEndpointObservations']])

    def test_new_observation_rejects_non_time_and_naive_or_reversed_stamps(self):
        for s in ('not-an-instant','2026-12-01T23:26:57','2026-10-17T23:00:00+08:00'):
            with self.subTest(clock=s), self.assertRaises(ValueError): run_mock(new_clock=s)