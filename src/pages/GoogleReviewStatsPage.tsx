// Google 評論每月統計（2026-12-04 Louis）：我管理的每家店，每個月幾則五星（以及其他星等）
//   資料：後端 google_review_archive（每天同步 Google 最新評論後長期保存；等 Google 商家 API 核准後會補齊完整歷史）
import { useEffect, useMemo, useState } from 'react';
import { googlePlacesApi } from '../services/api';

type StoreRow = { id: string; name: string; google_name?: string; rating?: number; total_reviews?: number; months: Record<string, number[]> };

// 愛民眼鏡門市（十甲、北屯、大墩、高應大、後甲）另外分組
const isAimin = (s: StoreRow) => /愛民/.test(s.name) || /愛民/.test(s.google_name || '');
const ymNow = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
const addMonths = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthsBetween = (a: string, b: string) => { const out: string[] = []; let x = a; while (x <= b && out.length < 36) { out.push(x); x = addMonths(x, 1); } return out; };

// 每月都在改評論的帳號（Louis 2026-12-08：改過的舊評論算當月，但同一帳號每個月都改要列警示）
function EditWatch() {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { googlePlacesApi.editWatch().then((r: any) => setRows(r.data || [])).catch(() => setRows([])); }, []);
  if (!rows) return null;
  return (
    <div className="bg-white rounded-lg shadow p-3 mb-6">
      <h2 className="text-lg font-bold text-red-700 mb-1">⚠️ 每月都在改評論的帳號<span className="text-sm font-normal text-gray-500 ml-2">{rows.length} 個</span></h2>
      <div className="text-xs text-gray-500 mb-2">同一則 Google 評論在 2 個以上不同月份被編輯過，或被截圖算分過 2 個以上不同月份。編輯紀錄從 2026/12/8 起累積。</div>
      {rows.length === 0 ? <div className="text-sm text-gray-400">目前沒有</div> : (
        <table className="min-w-full text-sm">
          <thead><tr className="bg-gray-50 text-gray-600"><th className="text-left px-2 py-1">評論帳號</th><th className="text-left px-2 py-1">門市</th><th className="text-left px-2 py-1">編輯過的月份</th><th className="text-left px-2 py-1">被算分的月份／上傳人</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.review_key} className="border-t align-top">
              <td className="px-2 py-1 font-medium">{r.reviewer_name || '—'}</td>
              <td className="px-2 py-1">{r.store || '—'}</td>
              <td className="px-2 py-1">{(r.edit_months || []).join('、') || '—'}</td>
              <td className="px-2 py-1">{(r.uploads || []).map((u: any) => `${u.year_month} ${u.employee || ''}`).join('；') || '—'}</td>
            </tr>))}</tbody>
        </table>)}
    </div>
  );
}

export default function GoogleReviewStatsPage() {
  const [from, setFrom] = useState(addMonths(ymNow(), -2));
  const [to, setTo] = useState(ymNow());
  const [data, setData] = useState<{ stores: StoreRow[]; tracking_since?: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState<'five' | 'all'>('five');

  const load = async () => {
    setLoading(true); setErr('');
    try { const res = await googlePlacesApi.reviewStats(from, to); setData(res.data); }
    catch (e: any) { setErr(e?.response?.data?.message || e.message || '讀取失敗'); }
    setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const months = useMemo(() => monthsBetween(from, to), [from, to]);
  const rows = useMemo(() => (data?.stores || []).filter((s) => !filter || `${s.name}${s.google_name || ''}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')), [data, filter]);
  const cell = (s: StoreRow, m: string) => { const c = s.months[m]; if (!c) return 0; return mode === 'five' ? c[5] : c[0]; };
  const sumRow = (s: StoreRow) => months.reduce((a, m) => a + cell(s, m), 0);

  return (
    <div className="max-w-6xl">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h1 className="text-2xl font-bold text-gray-900">⭐ Google 評論每月統計</h1>
      </div>
      <div className="bg-white rounded-lg shadow p-3 mb-4 flex items-center gap-3 flex-wrap text-sm">
        <label>從 <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} className="border rounded px-2 py-1" /></label>
        <label>到 <input type="month" value={to} onChange={(e) => setTo(e.target.value)} className="border rounded px-2 py-1" /></label>
        <button onClick={load} disabled={loading} className="px-4 py-1.5 text-white rounded disabled:opacity-50" style={{ backgroundColor: '#8b6f4e' }}>{loading ? '讀取中…' : '查詢'}</button>
        <select value={mode} onChange={(e) => setMode(e.target.value as any)} className="border rounded px-2 py-1">
          <option value="five">只看五星</option>
          <option value="all">全部星等</option>
        </select>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="搜尋門市" className="border rounded px-2 py-1 flex-1 min-w-[140px]" />
      </div>
      <div className="bg-amber-50 border border-amber-200 rounded p-3 mb-4 text-xs text-amber-900 leading-relaxed">
        2026/11/1～12/4 的評論已從 Google 地圖完整補抓；之後系統每天 5 次抓 Google 最新評論並保存。2026/10 以前的月份只有零星資料，等 Google 商家 API 核准後會補齊完整歷史。
        滑鼠移到數字上可以看各星等。
      </div>
      {err && <div className="text-red-600 text-sm mb-3">{err}</div>}
      <EditWatch />
      {[{ title: 'LOHAS 樂活眼鏡', list: rows.filter((s) => !isAimin(s)) }, { title: '愛民眼鏡', list: rows.filter(isAimin) }].filter((g) => g.list.length).map((g) => (
      <div key={g.title} className="mb-6">
      <h2 className="text-lg font-bold text-gray-800 mb-2">{g.title}<span className="text-sm font-normal text-gray-500 ml-2">{g.list.length} 家</span></h2>
      <div className="bg-white rounded-lg shadow overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-gray-600">
              <th className="text-left px-3 py-2 whitespace-nowrap">門市</th>
              {months.map((m) => <th key={m} className="text-right px-3 py-2 whitespace-nowrap">{m}</th>)}
              <th className="text-right px-3 py-2 whitespace-nowrap">合計</th>
              <th className="text-right px-3 py-2 whitespace-nowrap">Google 總評分</th>
            </tr>
          </thead>
          <tbody>
            {g.list.map((s) => (
              <tr key={s.id} className="border-t">
                <td className="px-3 py-2 whitespace-nowrap"><div className="font-medium text-gray-900">{s.name}</div>{s.google_name && <div className="text-xs text-gray-400">{s.google_name}</div>}</td>
                {months.map((m) => { const c = s.months[m]; const v = cell(s, m);
                  return <td key={m} className="text-right px-3 py-2" title={c ? `5★ ${c[5]}・4★ ${c[4]}・3★ ${c[3]}・2★ ${c[2]}・1★ ${c[1]}` : '沒有資料'}>
                    <span className={v ? 'font-semibold text-gray-900' : 'text-gray-300'}>{v}</span>
                    {mode === 'five' && c && c[0] > c[5] && <span className="text-xs text-red-500 ml-1">（非五星 {c[0] - c[5]}）</span>}
                  </td>; })}
                <td className="text-right px-3 py-2 font-bold">{sumRow(s)}</td>
                <td className="text-right px-3 py-2 text-gray-500 whitespace-nowrap">{s.rating ?? '—'} ★／{s.total_reviews ?? '—'} 則</td>
              </tr>
            ))}
            <tr className="border-t bg-gray-50 font-bold">
              <td className="px-3 py-2">合計</td>
              {months.map((m) => <td key={m} className="text-right px-3 py-2">{g.list.reduce((a, s) => a + cell(s, m), 0)}</td>)}
              <td className="text-right px-3 py-2">{g.list.reduce((a, s) => a + sumRow(s), 0)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      </div>
      ))}
    </div>
  );
}
