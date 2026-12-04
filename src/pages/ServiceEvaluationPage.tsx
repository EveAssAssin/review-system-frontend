import React, { useEffect, useState, useCallback } from 'react';
import { serviceEvaluationApi, settingsApi, reviewScreenshotsApi } from '../services/api';
import type { ServiceEvalScoringSettings, ReviewScreenshot } from '../types';
import { useAuth } from '../contexts/AuthContext';
import type { ServiceEvaluation, ServiceEvaluationOverviewRow } from '../types';
import { starStr } from '../utils/stars';

// ── 評分公式（與後端 service-evaluation.service.ts computeScore 一致）──
const EVAL = { REVIEW_RATE_MAX: 60, PROCESS_MAX: 20, PHONE_MAX: 20, DEDUCT: 5, NEW_PASS: 90, SCREENSHOT_TARGET: 20, SCREENSHOT_BONUS: 40 };

function computeScore(e: {
  glasses_count: number;
  website_review_count: number;
  negative_review_count: number;
  google_low_star_count: number;
  service_process_score: number;
  phone_survey_score: number;
}) {
  const reviewRate = e.glasses_count > 0 ? (e.website_review_count / e.glasses_count) * 100 : 0;
  const reviewRateScore = Math.min(EVAL.REVIEW_RATE_MAX, Math.max(0, reviewRate));
  const processScore = Math.min(EVAL.PROCESS_MAX, Math.max(0, e.service_process_score || 0));
  const phoneScore = Math.min(EVAL.PHONE_MAX, Math.max(0, e.phone_survey_score || 0));
  const deduction = (Math.max(0, e.google_low_star_count || 0) + Math.max(0, e.negative_review_count || 0)) * EVAL.DEDUCT;
  const total = Math.min(100, Math.max(0, Math.round(reviewRateScore + processScore + phoneScore - deduction)));
  return {
    review_rate: Math.round(reviewRate * 10) / 10,
    review_rate_score: Math.round(reviewRateScore * 10) / 10,
    process_score: processScore,
    phone_score: phoneScore,
    deduction,
    total,
  };
}

const scoreColor = (total: number) =>
  total >= 80 ? '#16a34a' : total >= 60 ? '#8b6f4e' : total >= 40 ? '#d97706' : '#dc2626';

// 取得目前年月 YYYY-MM
const currentYearMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// 門市固定順序（Louis 指定，所有表格一律照這個排）；同店再依姓名
const STORE_ORDER = ['板橋', '永和', '林口', '中壢', '新竹', '竹北', '六家', '東山', '潭子', '大里', '中科', '中清', '大墩', '鼎山', '南京', '文山', '熱河', '高美', '新左營', '楠梓'];
const storeRank = (name?: string | null) => {
  const n = String(name || '');
  const i = STORE_ORDER.findIndex(k => n.startsWith(k));
  return i === -1 ? 999 : i;
};
// 同店角色順序：店長／代理人 → 副店長 → 正職 → 其他 → 新人（Louis 2026-11-10）
//   店長代理＝人事名單對照(store_proxy_handler)；正職／新人＝市場系統該月名單；副店長看職稱
type RoleHints = { proxy?: Record<string, string>; fulltime?: string[]; newbies?: string[] };
const roleRank = (emp: any, h: RoleHints) => {
  const name = String(emp?.name || ''); const jt = String(emp?.jobtitle || '');
  if (h.proxy && emp?.store_name && h.proxy[emp.store_name] === name) return 0;
  if ((jt.includes('店長') && !jt.includes('副店長')) || jt.includes('代理')) return 0.5;
  if (jt.includes('副店長')) return 1;
  if ((h.newbies || []).includes(name) || jt.includes('新人')) return 4;
  if ((h.fulltime || []).includes(name)) return 2;
  return 3;
};
const sortByStoreOrder = (rows: any[], h: RoleHints = {}) => [...rows].sort((a, b) =>
  storeRank(a.employee?.store_name) - storeRank(b.employee?.store_name)
  || String(a.employee?.store_name || a.employee?.department || '').localeCompare(String(b.employee?.store_name || b.employee?.department || ''), 'zh-Hant')
  || roleRank(a.employee, h) - roleRank(b.employee, h)
  || String(a.employee?.name || '').localeCompare(String(b.employee?.name || ''), 'zh-Hant'));

const ServiceEvaluationPage: React.FC = () => {
  const { user } = useAuth();
  const [yearMonth, setYearMonth] = useState(currentYearMonth());
  const [rows, setRows] = useState<ServiceEvaluationOverviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ServiceEvaluation | null>(null);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [scoringSettings, setScoringSettings] = useState<ServiceEvalScoringSettings | null>(null);
  useEffect(() => {
    settingsApi.getScoringSettings().then(res => setScoringSettings(res.data)).catch(() => {});
  }, []);
  const isLegacyMode = (scoringSettings?.scoring_mode || 'legacy') === 'legacy';
  // 2026-11 起：店務目標制（每位正職 20 則五星好評；負評洗評論每則 20 另計；不再算分數）— Louis
  const isGoalMode = yearMonth >= '2026-11';
  const goalThreshold = (_ev: any) => 20; // 個人固定 20；負評洗評論另計
  const goalGood = (ev: any) => Number(ev?.verified_screenshot_count) || 0;
  // 個人還差幾則＝服務評鑑缺額＋負評洗評論缺額
  const goalLack = (ev: any) => Math.max(0, 20 - goalGood(ev)) + Math.max(0, 20 * (Number(ev?.negative_review_count) || 0) - (Number(ev?.wash_approved_count) || 0));
  const [savingProcessId, setSavingProcessId] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<{ id: string; employeeName: string; yearMonth: string; isLocked: boolean } | null>(null);
  const [inbox, setInbox] = useState<any[]>([]);
  const [pendingWash, setPendingWash] = useState<any[]>([]);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [washOpen, setWashOpen] = useState(false);
  const loadInbox = useCallback(async () => {
    try {
      const [inR, wR] = await Promise.all([
        reviewScreenshotsApi.getInbox(yearMonth),
        serviceEvaluationApi.getPendingWash(yearMonth),
      ]);
      setInbox(inR.data || []);
      setPendingWash(wR.data || []);
    } catch { /* ignore */ }
  }, [yearMonth]);
  useEffect(() => { loadInbox(); }, [loadInbox]);
  const [phoneSurveyFor, setPhoneSurveyFor] = useState<ServiceEvaluation | null>(null);

  const handleInlineProcessSave = async (id: string, value: number) => {
    setSavingProcessId(id);
    try {
      await serviceEvaluationApi.update(id, { service_process_score: value });
      await serviceEvaluationApi.recalc(id);
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || '儲存失敗');
    } finally {
      setSavingProcessId(null);
    }
  }; // employee_id 建立中
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{
    updated: { employee_name: string; erpid: string; glasses_count: number }[];
    evaluations_without_orders: string[];
    order_names_without_evaluation: { sale_op_id: string; employee_name: string; customers: number }[];
    total_order_customers: number;
  } | null>(null);
  const [reviewSyncing, setReviewSyncing] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [locking, setLocking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await serviceEvaluationApi.overview(yearMonth);
      let hints: RoleHints = {};
      try { const h = await settingsApi.roleHints(yearMonth); hints = (h && h.data) || {}; } catch { /* 取不到就只依門市排 */ }
      setRows(sortByStoreOrder(res.data || [], hints));
    } catch (err) {
      console.error('載入服務評鑑失敗:', err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [yearMonth]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (employeeId: string) => {
    setCreatingFor(employeeId);
    try {
      const res = await serviceEvaluationApi.create({ employee_id: employeeId, year_month: yearMonth }, user?.name);
      await load();
      setEditing(res.data); // 建立後直接開編輯
    } catch (err: any) {
      alert(err?.response?.data?.message || '建立失敗');
    } finally {
      setCreatingFor(null);
    }
  };

  const handleSyncGlasses = async () => {
    if (!confirm(`確定要同步 ${yearMonth} 的配鏡數？\n會從 E0123 抓取整月主力眼鏡訂單（約需 30~60 秒），依 erpid 比對更新各人員配鏡數。`)) return;
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await serviceEvaluationApi.syncGlasses(yearMonth);
      setSyncResult(res.data);
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || '同步失敗，請稍後再試');
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncWebsiteReviews = async () => {
    if (!confirm(`確定要同步 ${yearMonth} 的官網新增評價量？\n會以「次月快照 - 本月快照」推算增量；當月則用即時 API。`)) return;
    setReviewSyncing(true);
    setReviewMsg(null);
    try {
      const res = await serviceEvaluationApi.syncWebsiteReviews(yearMonth);
      const d = res.data;
      let msg = `官網評價量同步完成（終值來源：${d.end_source === 'live' ? '即時 API' : '次月快照'}）。成功更新 ${d.updated.length} 位。`;
      if (d.missing_start_snapshot.length > 0) msg += ` ⚠️ 缺本月快照：${d.missing_start_snapshot.join('、')}。`;
      if (d.missing_end_value.length > 0) msg += ` ⚠️ 缺次月快照：${d.missing_end_value.join('、')}。`;
      setReviewMsg(msg);
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || '同步失敗');
    } finally {
      setReviewSyncing(false);
    }
  };

  const handleTakeSnapshot = async () => {
    if (!confirm('確定要立即執行官網評價快照？\n會撈所有在職人員目前的官網評價累計數（約需 30~60 秒）。\n系統每月 1 號會自動快照，這裡是手動補拍/初始化用。')) return;
    setSnapshotting(true);
    setReviewMsg(null);
    try {
      const res = await serviceEvaluationApi.takeSnapshot();
      const d = res.data;
      setReviewMsg(`快照完成（${d.snapshot_ym}）：${d.employee_count} 位人員、共 ${d.total_reviews} 則評價。`);
    } catch (err: any) {
      alert(err?.response?.data?.message || '快照失敗');
    } finally {
      setSnapshotting(false);
    }
  };

  const handleOpenMonth = async () => {
    if (!confirm(`確定要開啟 ${yearMonth} 的評鑑？\n會為「評鑑名單」內、尚未建立評鑑的人員自動建立評鑑。`)) return;
    setOpening(true);
    try {
      const res = await serviceEvaluationApi.openMonth(yearMonth, user?.name);
      const d = res.data;
      setReviewMsg(`已開啟 ${d.year_month} 評鑑：名單 ${d.roster_count} 人，新建 ${d.created} 筆，略過 ${d.skipped} 筆。`);
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || '開啟失敗');
    } finally {
      setOpening(false);
    }
  };

  const [syncMarketMsg, setSyncMarketMsg] = useState<string | null>(null);
  const handleSyncMarket = async () => {
    if (!confirm(`要同步 ${yearMonth} 整月的市場部電訪審核結果嗎？`)) return;
    try {
      const res = await serviceEvaluationApi.syncMarketAudits(yearMonth);
      const r = res.data;
      setSyncMarketMsg(`市場部同步：抓 ${r.fetched} 筆、對到員工 ${r.matched}、更新 ${r.updated} 筆評鑑；找不到員工 ${r.missing?.length || 0} 人${r.missing?.length ? '：' + r.missing.join('、') : ''}`);
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || '市場部同步失敗');
    }
  };

  const handleLockToggle = async () => {
    const isLocked = rows.some(r => r.evaluation?.is_locked);
    const action = isLocked ? '解鎖' : '鎖定';
    const extra = isLocked ? '\n解鎖後即可再次編輯。' : '\n鎖定後該月分數即定案、不能再修改（仍可再解鎖）。';
    if (!confirm(`確定要${action} ${yearMonth} 的所有評鑑？${extra}`)) return;
    setLocking(true);
    try {
      if (isLocked) {
        const res = await serviceEvaluationApi.unlockMonth(yearMonth);
        setReviewMsg(`已解鎖 ${yearMonth}：${res.data.unlocked} 筆。`);
      } else {
        const res = await serviceEvaluationApi.lockMonth(yearMonth, user?.name);
        setReviewMsg(`已鎖定 ${yearMonth}：${res.data.locked} 筆，分數已定案保存。`);
      }
      await load();
    } catch (err: any) {
      alert(err?.response?.data?.message || `${action}失敗`);
    } finally {
      setLocking(false);
    }
  };

  const evaluatedCount = rows.filter(r => r.evaluation).length;
  const monthLocked = rows.some(r => r.evaluation?.is_locked);
  const avgScore = evaluatedCount > 0
    ? Math.round(rows.filter(r => r.evaluation).reduce((sum, r) => sum + (r.evaluation!.score?.total || 0), 0) / evaluatedCount)
    : 0;

  return (
    <div className="space-y-6">
      {!isGoalMode && <ScoringSettingsPanel isSuperAdmin={user?.role === 'super_admin'} settings={scoringSettings} onChange={setScoringSettings} />}

      {/* 待處理 inbox + 未完成洗評論 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className={`rounded-lg border ${inbox.length ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
          <button
            type="button"
            onClick={() => setInboxOpen(v => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-black/5 rounded-lg"
          >
            <div className="flex items-center gap-2">
              <span className="text-lg">📥</span>
              <span className="text-sm font-semibold">待處理截圖 inbox</span>
              <span className={`text-xs px-2 py-0.5 rounded ${inbox.length ? 'bg-amber-600 text-white' : 'bg-gray-200 text-gray-700'}`}>
                {inbox.length}
              </span>
            </div>
            <span className="text-gray-400 text-sm">{inboxOpen ? '▲' : '▼'}</span>
          </button>
          {inboxOpen && (
            <div className="border-t px-4 py-3 max-h-96 overflow-y-auto space-y-2">
              {inbox.length === 0 ? (
                <div className="text-xs text-gray-500 py-2">目前沒有待處理項目 ✓</div>
              ) : (
                inbox.map((row: any) => (
                  <div key={row.id} className="flex items-center gap-2 text-sm bg-white p-2 rounded border">
                    <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">
                      {row.status === 'awaiting_pick' ? '等員工選' : row.status === 'needs_review' ? '待覆核' : '處理中'}
                    </span>
                    <span className="font-medium">{row.employees?.name || '(未知)'}</span>
                    <span className="text-xs text-gray-400">{row.employees?.store_name || row.employees?.department || ''}</span>
                    <span className="flex-1 text-xs text-gray-500 truncate">
                      {row.reviewer_name && <span className="mr-1">{row.reviewer_name}:</span>}
                      {row.content || (row.ai_raw_extraction?.reviews?.length ? `${row.ai_raw_extraction.reviews.length} 則候選` : '(尚無資料)')}
                    </span>
                    <button
                      onClick={() => {
                        const empId = row.employee_id;
                        const evRow = rows.find(r => r.employee?.id === empId && r.evaluation);
                        if (evRow?.evaluation) {
                          setInspecting({
                            id: evRow.evaluation.id,
                            employeeName: row.employees?.name || '(未知)',
                            yearMonth: evRow.evaluation.year_month,
                            isLocked: !!evRow.evaluation.is_locked,
                          });
                        }
                      }}
                      className="text-xs text-[#8b6f4e] hover:underline"
                    >
                      打開
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        <div className={`rounded-lg border ${pendingWash.length ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'}`}>
          <button
            type="button"
            onClick={() => setWashOpen(v => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-black/5 rounded-lg"
          >
            <div className="flex items-center gap-2">
              <span className="text-lg">🚨</span>
              <span className="text-sm font-semibold">未完成洗評論</span>
              <span className={`text-xs px-2 py-0.5 rounded ${pendingWash.length ? 'bg-red-600 text-white' : 'bg-gray-200 text-gray-700'}`}>
                {pendingWash.reduce((sum: number, g: any) => sum + g.pending_count, 0)} 筆 / {pendingWash.length} 人
              </span>
            </div>
            <span className="text-gray-400 text-sm">{washOpen ? '▲' : '▼'}</span>
          </button>
          {washOpen && (
            <div className="border-t px-4 py-3 max-h-96 overflow-y-auto space-y-2">
              {pendingWash.length === 0 ? (
                <div className="text-xs text-gray-500 py-2">全部洗完了 ✓</div>
              ) : (
                pendingWash.map((g: any) => (
                  <div key={g.employee_id} className="bg-white p-2 rounded border">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-medium">{g.employee_name}</span>
                      <span className="text-xs text-gray-400">{g.store_name || g.department || ''}</span>
                      <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 ml-auto">
                        {g.pending_count} 筆未完成
                      </span>
                    </div>
                    <div className="text-xs text-gray-600 mt-1 flex flex-wrap gap-2">
                      {g.pending.slice(0, 5).map((p: any) => (
                        <a
                          key={p.review_id}
                          href={`/reviews/${p.review_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-1.5 py-0.5 border rounded hover:bg-gray-50"
                          title={p.wash_status ? `wash 狀態：${p.wash_status}${p.deadline ? '，deadline ' + new Date(p.deadline).toLocaleDateString('zh-TW') : ''}` : '尚未建立洗評論任務'}
                        >
                          #{p.review_number ?? '?'} {p.wash_status || '未建立'}
                        </a>
                      ))}
                      {g.pending.length > 5 && (
                        <span className="text-gray-400">…還有 {g.pending.length - 5} 筆</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex justify-between items-center flex-wrap gap-3">
        <h2 className="text-2xl font-bold">服務評鑑</h2>
        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600">評鑑月份</label>
          <input
            type="month"
            value={yearMonth}
            onChange={e => setYearMonth(e.target.value)}
            className="px-3 py-2 border rounded"
          />
          {!isGoalMode && (
          <button
            onClick={handleSyncGlasses}
            disabled={syncing}
            className="px-4 py-2 text-sm text-white rounded disabled:opacity-50"
            style={{ backgroundColor: '#5b7fad' }}>
            {syncing ? '同步中...（約 30~60 秒）' : '🔄 同步配鏡數'}
          </button>
          )}
          {!isGoalMode && (
          <button
            onClick={handleSyncWebsiteReviews}
            disabled={reviewSyncing}
            className="px-4 py-2 text-sm text-white rounded disabled:opacity-50"
            style={{ backgroundColor: '#5b7fad' }}>
            {reviewSyncing ? '同步中...' : '🔄 同步官網評價量'}
          </button>
          )}
          {!isGoalMode && (
          <button
            onClick={handleTakeSnapshot}
            disabled={snapshotting}
            className="px-4 py-2 text-sm border rounded disabled:opacity-50"
            title="系統每月 1 號自動快照，這裡是手動補拍/初始化用">
            {snapshotting ? '快照中...' : '📸 立即快照'}
          </button>
          )}
          <button
            onClick={handleOpenMonth}
            disabled={opening}
            className="px-4 py-2 text-sm text-white rounded disabled:opacity-50"
            style={{ backgroundColor: '#8b6f4e' }}>
            {opening ? '開啟中...' : '＋ 開啟本月評鑑'}
          </button>
          {!isGoalMode && (
          <button
            onClick={handleSyncMarket}
            className="px-3 py-1.5 text-sm rounded bg-amber-600 hover:bg-amber-700 text-white"
            title="同步市場部電訪審核（第三項 30 分）"
          >
            🛒 同步市場部
          </button>
          )}
          <button
            onClick={handleLockToggle}
            disabled={locking}
            className="px-4 py-2 text-sm border rounded disabled:opacity-50"
            style={monthLocked ? { backgroundColor: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' } : {}}>
            {locking ? '處理中...' : monthLocked ? '🔓 解鎖本月' : '🔒 鎖定本月'}
          </button>
        </div>
      </div>

      {/* 官網評價量同步訊息 */}
      {reviewMsg && (
        <div className="bg-white rounded-lg shadow p-4 text-sm flex items-start justify-between gap-3">
          <span className="text-gray-700">{reviewMsg}</span>
          <button onClick={() => setReviewMsg(null)} className="text-gray-400 hover:text-gray-600 text-xs flex-shrink-0">關閉 ✕</button>
        </div>
      )}

        {syncMarketMsg && (
          <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded flex items-start justify-between text-sm text-amber-900">
            <div className="whitespace-pre-wrap flex-1 mr-3">{syncMarketMsg}</div>
            <button onClick={() => setSyncMarketMsg(null)} className="text-gray-400 hover:text-gray-600 text-xs flex-shrink-0">關閉 ✕</button>
          </div>
        )}

      {/* 同步結果 */}
      {syncResult && (
        <div className="bg-white rounded-lg shadow p-4 text-sm space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#8b6f4e]">配鏡數同步結果</span>
            <button onClick={() => setSyncResult(null)} className="text-gray-400 hover:text-gray-600 text-xs">關閉 ✕</button>
          </div>
          <div className="text-gray-600">
            E0123 整月主力眼鏡共 <strong>{syncResult.total_order_customers}</strong> 張；
            成功更新 <strong className="text-green-600">{syncResult.updated.length}</strong> 位人員的配鏡數。
          </div>
          {syncResult.evaluations_without_orders.length > 0 && (
            <div className="text-orange-600 text-xs">
              ⚠️ 有評鑑但訂單對不到（erpid 無主力眼鏡訂單）：
              {syncResult.evaluations_without_orders.join('、')}
            </div>
          )}
          {syncResult.order_names_without_evaluation.length > 0 && (
            <div className="text-gray-500 text-xs">
              ℹ️ 有主力眼鏡訂單但尚未建立評鑑：
              {syncResult.order_names_without_evaluation
                .map(o => `${o.employee_name || '(未填名)'}[${o.sale_op_id}]×${o.customers}`)
                .join('、')}
            </div>
          )}
        </div>
      )}

      {/* 統計卡 */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-lg shadow text-center">
          <div className="text-2xl font-bold text-[#8b6f4e]">{rows.length}</div>
          <div className="text-gray-500 text-sm">評鑑名單</div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow text-center">
          <div className="text-2xl font-bold text-green-600">{evaluatedCount}</div>
          <div className="text-gray-500 text-sm">已評鑑</div>
        </div>
        {isGoalMode ? (() => {
          const evs = rows.map(r => r.evaluation).filter(Boolean) as any[];
          const passN = evs.filter(ev => goalLack(ev) === 0).length;
          return (
            <div className="bg-white p-4 rounded-lg shadow text-center">
              <div className="text-2xl font-bold" style={{ color: passN === evs.length && evs.length > 0 ? '#16a34a' : '#dc2626' }}>{passN} / {evs.length}</div>
              <div className="text-gray-500 text-sm">個人達標人數（好評達門檻）</div>
            </div>
          );
        })() : (
        <div className="bg-white p-4 rounded-lg shadow text-center">
          <div className="text-2xl font-bold" style={{ color: scoreColor(avgScore) }}>{avgScore}</div>
          <div className="text-gray-500 text-sm">平均分數</div>
        </div>
        )}
      </div>

      {/* 公式說明 */}
      {isGoalMode ? (
      <div className="bg-[#faf9f6] border rounded-lg p-3 text-xs text-gray-700" style={{ borderColor: '#ede8e2' }}>
        <span className="font-semibold">評鑑規則（2026 年 11 月起，同店務目標）：</span>
        每位正職固定完成 <b>20 則 Google 五星好評截圖</b>（服務評鑑上傳）；每則負評另外在該負評的洗評論補 <b>20 則</b>（分開傳、分開算）。
        每則負評由店長／代理人填 1 份負評改善書。全店正職達標、洗評論補滿、改善書交齊才算門市達成（以店務目標看板為準）。
      </div>
      ) : (
      <div className="bg-[#faf9f6] border rounded-lg p-3 text-xs text-gray-600" style={{ borderColor: '#ede8e2' }}>
        <span className="font-semibold">評分公式：</span>
        人員評論率（官網評價數 ÷ 配鏡數 × 100，1%=1分，上限 60）
        ＋ 服務流程分數（上限 20）＋ 電訪好評數（上限 20）
        － google 2星以下 ×5 － 評價負評 ×5　＝　總分（0~100）
      </div>
      )}

      {monthLocked && (
        <div className="rounded-lg p-3 text-sm" style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c' }}>
          🔒 {yearMonth} 評鑑已鎖定（月結算定案），{isGoalMode ? '好評截圖數已定案' : '分數已保存'}。需修改請按上方「🔓 解鎖本月」。
        </div>
      )}

      {/* 列表 */}
      <div className="bg-white rounded-lg shadow overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-gray-500">載入中...</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            尚無評鑑名單。請到「員工列表」把要評鑑的人員「需評鑑」開關打開，再回此頁按「開啟本月評鑑」。
          </div>
        ) : (
          <table className="w-full min-w-[820px]">
            <thead className="bg-[#f9f6f2]">
              <tr>
                <th className="px-3 py-3 text-left text-sm font-medium text-gray-600">員工</th>
                {isGoalMode ? (
                  <>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">五星好評截圖</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">本人負評</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">門檻</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">個人結果</th>
                  </>
                ) : isLegacyMode ? (
                  <>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">配鏡數</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">評論率</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">服務流程</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">電訪好評</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">扣分</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">總分</th>
                  </>
                ) : (
                  <>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">評論截圖</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">負評處理</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">市場部電訪</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">總分</th>
                    <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">通過</th>
                  </>
                )}
                <th className="px-3 py-3 text-center text-sm font-medium text-gray-600">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(row => {
                const ev = row.evaluation;
                const sc = ev?.score;
                return (
                  <tr key={row.employee.id} className="hover:bg-[#f9f6f2]">
                    <td className="px-3 py-3">
                      <div className="font-medium">{row.employee.name}</div>
                      <div className="text-xs text-gray-400">{row.employee.store_name || row.employee.department || '-'}</div>
                    </td>
                    {ev ? (
                      <>
                        {isGoalMode ? (
                          <>
                            <td className="px-3 py-3 text-center text-sm">
                              <div className="font-medium">{goalGood(ev)}</div>
                            </td>
                            <td className={`px-3 py-3 text-center text-sm ${(Number(ev.negative_review_count) || 0) > 0 ? 'text-red-600 font-medium' : 'text-gray-400'}`}>
                              {ev.negative_review_count ?? 0}
                              {(Number(ev.negative_review_count) || 0) > 0 && (
                                <div className="text-xs">洗評論 {ev.wash_approved_count ?? 0}/{20 * (Number(ev.negative_review_count) || 0)}</div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-center text-sm">
                              <div className="font-medium">{goalThreshold(ev)}</div>
                            </td>
                            <td className="px-3 py-3 text-center">
                              {goalLack(ev) === 0 ? (
                                <span className="text-xs px-2 py-1 rounded bg-green-100 text-green-700">✓ 達標</span>
                              ) : (
                                <span className="text-xs px-2 py-1 rounded bg-red-50 text-red-600">✗ 差 {goalLack(ev)} 則</span>
                              )}
                              {ev.is_locked && <span title="已鎖定" className="ml-1">🔒</span>}
                            </td>
                          </>
                        ) : isLegacyMode ? (
                          <>
                            <td className="px-3 py-3 text-center text-sm">{ev.glasses_count}</td>
                            <td
                              className="px-3 py-3 text-center text-sm cursor-help"
                              title={`本月新增 ${ev.website_review_count} 則 / 累計 ${ev.cumulative_review_count ?? 0} 則`}
                            >
                              {sc?.review_rate}%
                              <div className="text-xs text-gray-400">
                                {ev.website_review_count}/{ev.cumulative_review_count ?? 0}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center text-sm">
                              {ev.is_locked ? (
                                ev.service_process_score
                              ) : (
                                <input
                                  type="number"
                                  min={0}
                                  max={EVAL.PROCESS_MAX}
                                  step={1}
                                  defaultValue={ev.service_process_score}
                                  disabled={savingProcessId === ev.id}
                                  onBlur={(e) => {
                                    const v = Math.max(0, Math.min(EVAL.PROCESS_MAX, Number(e.currentTarget.value) || 0));
                                    if (v !== ev.service_process_score) handleInlineProcessSave(ev.id, v);
                                    else e.currentTarget.value = String(ev.service_process_score);
                                  }}
                                  onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }}
                                  className="w-16 text-center border rounded px-1 py-0.5 disabled:opacity-50 focus:outline-none focus:ring-1 focus:ring-[#8b6f4e]"
                                  title={`0~${EVAL.PROCESS_MAX} 分，按 Enter 或失焦自動存檔`}
                                />
                              )}
                            </td>
                            <td className="px-3 py-3 text-center text-sm">
                              <button
                                type="button"
                                onClick={() => setPhoneSurveyFor(ev)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-[#f5f0eb] focus:outline-none"
                                title="點擊上傳錄音 / 編輯分數"
                              >
                                <span className="font-medium">{ev.phone_survey_score}</span>
                                {ev.phone_survey_audio_url ? (
                                  <span className="text-xs" title="已上傳錄音">🎧</span>
                                ) : (
                                  <span className="text-xs text-gray-400" title="尚未上傳錄音">📁</span>
                                )}
                              </button>
                            </td>
                            <td className="px-3 py-3 text-center text-sm text-red-600">
                              -{sc?.deduction}
                              <div className="text-xs text-gray-400">低星{ev.google_low_star_count}/負評{ev.negative_review_count}</div>
                            </td>
                            <td className="px-3 py-3 text-center">
                              <span className="text-lg font-bold" style={{ color: scoreColor(sc?.total || 0) }}>
                                {sc?.total}
                              </span>
                              {ev.is_locked && <span title="已鎖定" className="ml-1">🔒</span>}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-3 py-3 text-center text-sm">
                              <div className="font-medium">{sc?.new_screenshot_score ?? 0} 分</div>
                              <div className="text-xs text-gray-400">{ev.verified_screenshot_count ?? 0} / {EVAL.SCREENSHOT_TARGET}</div>
                            </td>
                            <td className="px-3 py-3 text-center text-sm">
                              <div className="font-medium">{sc?.new_negative_score ?? 0} 分</div>
                              <div className="text-xs text-gray-400">{ev.no_negative_or_washed ? '✓ 無負評/全洗完' : '尚未滿足'}</div>
                            </td>
                            <td className="px-3 py-3 text-center text-sm" title={ev.market_audit_note || ''}>
                              <div className="font-medium">{sc?.new_market_score ?? 0} 分</div>
                              <div className="text-xs text-gray-400">
                                {ev.market_audit_result == null ? '尚未審' : ev.market_audit_passed ? '✓ pass' : '✗ fail'}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center">
                              <span className="text-lg font-bold" style={{ color: sc?.new_passed ? '#16a34a' : '#dc2626' }}>
                                {sc?.new_total ?? 0}
                              </span>
                              {ev.is_locked && <span title="已鎖定" className="ml-1">🔒</span>}
                            </td>
                            <td className="px-3 py-3 text-center">
                              <span className={`text-xs px-2 py-1 rounded ${sc?.new_passed ? 'bg-green-100 text-green-700' : 'bg-red-50 text-red-600'}`}>
                                {sc?.new_passed ? '✓ 通過' : '✗ 未通過'}
                              </span>
                            </td>
                          </>
                        )}
                        <td className="px-3 py-3 text-center">
                          <div className="flex items-center justify-center gap-2 text-sm">
                            <button
                              onClick={() => setEditing(ev)}
                              className="text-[#8b6f4e] hover:underline">
                              {ev.is_locked ? '檢視' : '編輯'}
                            </button>
                            <button
                              onClick={() => setInspecting({
                                id: ev.id,
                                employeeName: row.employee.name,
                                yearMonth: ev.year_month,
                                isLocked: !!ev.is_locked,
                              })}
                              className="text-gray-500 hover:text-[#8b6f4e] hover:underline"
                              title={`抽查截圖（已驗證 ${ev.verified_screenshot_count ?? 0}/${EVAL.SCREENSHOT_TARGET}）`}
                            >
                              📷 {ev.verified_screenshot_count ?? 0}
                            </button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <td colSpan={isGoalMode ? 5 : isLegacyMode ? 7 : 6} className="px-3 py-3 text-center">
                        <span className="text-gray-400 text-sm mr-3">尚未評鑑</span>
                        <button
                          onClick={() => handleCreate(row.employee.id)}
                          disabled={creatingFor === row.employee.id}
                          className="px-3 py-1 text-sm text-white rounded disabled:opacity-50"
                          style={{ backgroundColor: '#8b6f4e' }}>
                          {creatingFor === row.employee.id ? '建立中...' : '建立評鑑'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <EvaluationEditModal
          evaluation={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
          onOpenPhoneSurvey={() => { setPhoneSurveyFor(editing); setEditing(null); }}
        />
      )}

      {phoneSurveyFor && (
        <PhoneSurveyModal
          evaluation={phoneSurveyFor}
          onClose={() => setPhoneSurveyFor(null)}
          onSaved={() => { setPhoneSurveyFor(null); load(); }}
        />
      )}

      {inspecting && (
        <ScreenshotInspectModal
          serviceEvalId={inspecting.id}
          employeeName={inspecting.employeeName}
          yearMonth={inspecting.yearMonth}
          isLocked={inspecting.isLocked}
          onClose={() => setInspecting(null)}
          onChange={load}
        />
      )}
    </div>
  );
};

// ── 編輯 Modal ───────────────────────────────────────────
interface EditModalProps {
  evaluation: ServiceEvaluation;
  onClose: () => void;
  onSaved: () => void;
  onOpenPhoneSurvey?: () => void;
}

const EvaluationEditModal: React.FC<EditModalProps> = ({ evaluation, onClose, onSaved, onOpenPhoneSurvey }) => {
  // 2026-11 起門檻制：不顯示舊分數欄位
  const isGoalEvYM = (ym?: string) => String(ym || '') >= '2026-11';
  const [form, setForm] = useState<any>({
    glasses_count: evaluation.glasses_count,
    website_review_count: evaluation.website_review_count,
    negative_review_count: evaluation.negative_review_count,
    google_low_star_count: evaluation.google_low_star_count,
    service_process_score: evaluation.service_process_score,
    phone_survey_score: evaluation.phone_survey_score,
    market_audit_passed: evaluation.market_audit_passed,  // 手動 override 用
    note: evaluation.note || '',
  });
  const [saving, setSaving] = useState(false);
  const [recalcing, setRecalcing] = useState(false);

  const sc = computeScore(form);
  const locked = !!evaluation.is_locked;

  const numField = (key: keyof typeof form, value: string) => {
    const n = value === '' ? 0 : parseInt(value, 10);
    setForm((f: any) => ({ ...f, [key]: isNaN(n) ? 0 : Math.max(0, n) }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await serviceEvaluationApi.update(evaluation.id, form);
      onSaved();
    } catch (err: any) {
      const msg = err?.response?.data?.message || '儲存失敗';
      // 電訪好評未上傳錄音的錯誤 → 提示直接按下方「上傳錄音檔」
      if (msg.includes('錄音檔') && onOpenPhoneSurvey) {
        if (confirm(msg + '\n\n要現在上傳錄音檔嗎？')) {
          onOpenPhoneSurvey();
        }
      } else {
        alert(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRecalc = async () => {
    setRecalcing(true);
    try {
      const res = await serviceEvaluationApi.recalc(evaluation.id);
      const d = res.data as ServiceEvaluation;
      setForm((f: any) => ({
        ...f,
        website_review_count: d.website_review_count,
        negative_review_count: d.negative_review_count,
        glasses_count: d.glasses_count,
        google_low_star_count: d.google_low_star_count,
      }));
    } catch (err: any) {
      alert(err?.response?.data?.message || '重新計算失敗');
    } finally {
      setRecalcing(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm('確定要刪除此評鑑？')) return;
    setSaving(true);
    try {
      await serviceEvaluationApi.remove(evaluation.id);
      onSaved();
    } catch (err: any) {
      alert(err?.response?.data?.message || '刪除失敗');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          <div className="flex justify-between items-start mb-4">
            <div>
              <h2 className="text-xl font-bold">服務評鑑</h2>
              <div className="text-sm text-gray-500">
                {evaluation.employees?.name} · {evaluation.year_month}
              </div>
            </div>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl">✕</button>
          </div>

          {isGoalEvYM(evaluation.year_month) ? (
          <div className="rounded-lg p-4 mb-4 text-sm" style={{ backgroundColor: '#faf9f6', border: '1px solid #ede8e2' }}>
            <div className="text-xs text-gray-500 mb-1">本月目標（2026 年 11 月起門檻制）</div>
            <div>五星好評截圖：<b>{evaluation.verified_screenshot_count ?? 0}</b> / <b>20</b> 則（每人固定 20）{(Number(evaluation.negative_review_count) || 0) > 0 && <>｜負評 {evaluation.negative_review_count} 則・洗評論 <b>{evaluation.wash_approved_count ?? 0}</b> / {20 * (Number(evaluation.negative_review_count) || 0)}（在該則負評下補，分開算）</>}</div>
            <div className="text-xs text-gray-500 mt-1">好評數由員工上傳截圖自動驗證、負評數由評價紀錄自動計算，不需手動填分數。</div>
          </div>
          ) : (
          <>
          {/* 總分預覽 */}
          <div className="rounded-lg p-4 mb-4 text-center" style={{ backgroundColor: '#faf9f6', border: '1px solid #ede8e2' }}>
            <div className="text-xs text-gray-500 mb-1">即時總分</div>
            <div className="text-4xl font-bold" style={{ color: scoreColor(sc.total) }}>{sc.total}</div>
            <div className="text-xs text-gray-500 mt-2">
              評論率 {sc.review_rate_score} ＋ 流程 {sc.process_score} ＋ 電訪 {sc.phone_score} － 扣分 {sc.deduction}
            </div>
          </div>

          </>
          )}
          {locked && (
            <div className="rounded-lg p-3 mb-4 text-sm" style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c' }}>
              🔒 此評鑑已於月結算時鎖定，所有欄位唯讀。需修改請先在列表上方「🔓 解鎖本月」。
            </div>
          )}

          <div className="space-y-3">
            {!isGoalEvYM(evaluation.year_month) && (<>
            {/* 配鏡數 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                配鏡數 <span className="text-xs text-gray-400">（外部 API；目前可手動填）</span>
              </label>
              <input type="number" min={0} value={form.glasses_count}
                onChange={e => numField('glasses_count', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
            </div>

            {/* 官網新增評價量 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                官網新增評價量 <span className="text-xs text-gray-400">（自動帶入，可覆寫）</span>
              </label>
              <input type="number" min={0} value={form.website_review_count}
                onChange={e => numField('website_review_count', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
            </div>

            {/* 評價紀錄負評數 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                評價紀錄負評數 <span className="text-xs text-gray-400">（自動帶入，可覆寫；每筆 -5）</span>
              </label>
              <input type="number" min={0} value={form.negative_review_count}
                onChange={e => numField('negative_review_count', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
            </div>

            {/* google 2星以下 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                google 2星以下評價數 <span className="text-xs text-gray-400">（Google API；目前可手動填；每筆 -5）</span>
              </label>
              <input type="number" min={0} value={form.google_low_star_count}
                onChange={e => numField('google_low_star_count', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
            </div>

            {/* 服務流程分數 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                服務流程分數 <span className="text-xs text-gray-400">（公關部填，0~20）</span>
              </label>
              <input type="number" min={0} max={20} value={form.service_process_score}
                onChange={e => numField('service_process_score', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
            </div>

            {/* 電訪好評數 + 錄音檔上傳 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                電訪好評數 <span className="text-xs text-gray-400">（公關部填，0~20；&gt;0 必須先上傳錄音檔）</span>
              </label>
              <input type="number" min={0} max={20} value={form.phone_survey_score}
                onChange={e => numField('phone_survey_score', e.target.value)}
                disabled={locked}
                className="w-full px-3 py-2 border rounded" />
              {/* 錄音檔狀態 + 上傳按鈕 */}
              <div className="mt-2 flex items-center gap-2 text-xs">
                {evaluation.phone_survey_audio_url ? (
                  <div className="flex items-center gap-2 flex-1">
                    <span className="px-2 py-1 rounded bg-green-50 text-green-700 border border-green-200">
                      🎧 已上傳錄音
                      {evaluation.phone_survey_audio_name && (
                        <span className="ml-1 text-green-600">（{evaluation.phone_survey_audio_name}）</span>
                      )}
                    </span>
                    <a href={evaluation.phone_survey_audio_url} target="_blank" rel="noopener noreferrer"
                      className="text-blue-600 hover:underline">試聽</a>
                  </div>
                ) : (
                  <div className={`flex-1 px-2 py-1 rounded border ${form.phone_survey_score > 0 ? 'bg-yellow-50 text-yellow-800 border-yellow-300' : 'bg-gray-50 text-gray-500 border-gray-200'}`}>
                    {form.phone_survey_score > 0
                      ? '⚠️ 尚未上傳錄音檔，將無法儲存分數'
                      : '📁 尚未上傳錄音檔'}
                  </div>
                )}
                {!locked && onOpenPhoneSurvey && (
                  <button type="button" onClick={onOpenPhoneSurvey}
                    className="px-3 py-1 rounded bg-[#8b6f4e] hover:bg-[#7a6040] text-white text-xs whitespace-nowrap">
                    {evaluation.phone_survey_audio_url ? '🔄 換錄音檔' : '📤 上傳錄音檔'}
                  </button>
                )}
              </div>
            </div>

            {/* 市場部電訪（新公式 30 分） */}
            <div className="border-t pt-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                🔵 市場部電訪 <span className="text-xs text-gray-400">（新公式：pass = 30 分）</span>
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                {[
                  { v: true, label: '✓ 通過', cls: form.market_audit_passed === true ? 'bg-green-600 text-white' : 'bg-white border text-green-700 border-green-300' },
                  { v: false, label: '✗ 未通過', cls: form.market_audit_passed === false ? 'bg-red-600 text-white' : 'bg-white border text-red-700 border-red-300' },
                  { v: null, label: '尚未審', cls: form.market_audit_passed == null ? 'bg-gray-600 text-white' : 'bg-white border text-gray-600 border-gray-300' },
                ].map(opt => (
                  <button
                    key={String(opt.v)}
                    type="button"
                    disabled={locked}
                    onClick={() => setForm((f: any) => ({ ...f, market_audit_passed: opt.v }))}
                    className={`px-3 py-1.5 rounded text-sm ${opt.cls}`}
                  >{opt.label}</button>
                ))}
              </div>
              <div className="text-xs text-gray-500 mt-1">
                💡 若市場部 API 沒同步或需手動 override，PR 可直接改此欄位
                {evaluation.market_audit_note && (
                  <div className="mt-1 italic text-gray-400">原備註：{evaluation.market_audit_note}</div>
                )}
              </div>
            </div>

            </>)}
            {/* 備註 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">備註</label>
              <textarea rows={2} disabled={locked} value={form.note}
                onChange={e => setForm((f: any) => ({ ...f, note: e.target.value }))}
                className="w-full px-3 py-2 border rounded text-sm" placeholder="選填..." />
            </div>
          </div>

          {locked ? (
            <div className="flex items-center justify-end mt-5">
              <button onClick={onClose} className="px-4 py-2 border rounded text-sm">關閉</button>
            </div>
          ) : (
            <div className="flex items-center justify-between mt-5">
              <div className="flex gap-2">
                <button onClick={handleRecalc} disabled={recalcing}
                  className="px-3 py-2 text-sm border rounded hover:bg-gray-50 disabled:opacity-50">
                  {recalcing ? '計算中...' : '🔄 重新計算自動值'}
                </button>
                <button onClick={handleDelete} disabled={saving}
                  className="px-3 py-2 text-sm text-red-500 border border-red-200 rounded hover:bg-red-50 disabled:opacity-50">
                  刪除
                </button>
              </div>
              <div className="flex gap-2">
                <button onClick={onClose} className="px-4 py-2 border rounded text-sm">取消</button>
                <button onClick={handleSave} disabled={saving}
                  className="px-4 py-2 text-white rounded text-sm disabled:opacity-50"
                  style={{ backgroundColor: '#8b6f4e' }}>
                  {saving ? '儲存中...' : '儲存'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};


// ── 電訪好評 Modal ───────────────────────────────────────────
interface PhoneSurveyModalProps {
  evaluation: ServiceEvaluation;
  onClose: () => void;
  onSaved: () => void;
}

const PhoneSurveyModal: React.FC<PhoneSurveyModalProps> = ({ evaluation, onClose, onSaved }) => {
  const [row, setRow] = useState<any>({
    phone_survey_audio_url: evaluation.phone_survey_audio_url,
    phone_survey_audio_name: evaluation.phone_survey_audio_name,
    phone_survey_audio_uploaded_at: evaluation.phone_survey_audio_uploaded_at,
    phone_survey_transcript: evaluation.phone_survey_transcript,
    phone_survey_transcript_status: evaluation.phone_survey_transcript_status || 'idle',
    phone_survey_transcript_error: evaluation.phone_survey_transcript_error,
  });
  const [score, setScore] = useState<number>(evaluation.phone_survey_score || 0);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showRawText, setShowRawText] = useState(false);

  const isLocked = !!evaluation.is_locked;
  const status = row.phone_survey_transcript_status as 'idle' | 'transcribing' | 'done' | 'failed';
  const hasAudio = !!row.phone_survey_audio_url;
  const canSaveScore = hasAudio; // 「必須有錄音才能存分數」這條規則
  const transcribing = status === 'transcribing';

  // 輪詢轉錄狀態
  useEffect(() => {
    if (!transcribing) return;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await serviceEvaluationApi.getPhoneSurveyAudio(evaluation.id);
        if (stopped) return;
        setRow(res.data);
      } catch {
        /* 短暫網路錯誤忽略 */
      }
    };
    const t = setInterval(tick, 3000);
    return () => { stopped = true; clearInterval(t); };
  }, [transcribing, evaluation.id]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!f.type.startsWith('audio/')) {
      setErr(`不是音檔（${f.type || '未知'}）`);
      return;
    }
    if (f.size > 50 * 1024 * 1024) {
      setErr(`檔案 ${(f.size / 1048576).toFixed(1)}MB 超過 50MB`);
      return;
    }
    setErr(null);
    setUploading(true);
    try {
      const res = await serviceEvaluationApi.uploadPhoneSurveyAudio(evaluation.id, f);
      setRow(res.data);
    } catch (ex: any) {
      setErr(ex?.response?.data?.message || '上傳失敗');
    } finally {
      setUploading(false);
      e.target.value = ''; // reset
    }
  };

  const onDeleteAudio = async () => {
    if (!confirm('確定要刪除這段錄音？\n刪除後分數會自動歸 0。')) return;
    setDeleting(true);
    setErr(null);
    try {
      await serviceEvaluationApi.deletePhoneSurveyAudio(evaluation.id);
      setRow({
        phone_survey_audio_url: null,
        phone_survey_audio_name: null,
        phone_survey_audio_uploaded_at: null,
        phone_survey_transcript: null,
        phone_survey_transcript_status: 'idle',
        phone_survey_transcript_error: null,
      });
      setScore(0);
    } catch (ex: any) {
      setErr(ex?.response?.data?.message || '刪除失敗');
    } finally {
      setDeleting(false);
    }
  };

  const onSaveScore = async () => {
    if (!canSaveScore && score > 0) {
      setErr('沒有錄音不能存分數');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await serviceEvaluationApi.update(evaluation.id, { phone_survey_score: score });
      await serviceEvaluationApi.recalc(evaluation.id);
      onSaved();
    } catch (ex: any) {
      setErr(ex?.response?.data?.message || '儲存失敗');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b flex items-center justify-between">
          <div>
            <div className="font-semibold">電訪好評 — {evaluation.employees?.name || '員工'}</div>
            <div className="text-xs text-gray-500">{evaluation.year_month}</div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg">✕</button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {err && (
            <div className="px-3 py-2 rounded bg-red-50 text-red-700 text-sm border border-red-200">{err}</div>
          )}

          {/* Step 1: 錄音 */}
          <section>
            <div className="text-sm font-medium mb-2">① 電訪錄音</div>
            {!hasAudio ? (
              <div>
                <label className={`inline-block px-3 py-1.5 text-sm rounded cursor-pointer text-white ${uploading || isLocked ? 'bg-gray-400' : 'bg-[#8b6f4e] hover:bg-[#7a6040]'}`}>
                  {uploading ? '上傳中…' : '選擇錄音檔'}
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={onFile}
                    disabled={uploading || isLocked}
                  />
                </label>
                <p className="text-xs text-gray-500 mt-1">支援 mp3 / wav / m4a / webm / ogg；上限 50MB；上傳後會背景跑文字稿（Whisper + Claude）。</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-sm flex items-center gap-2">
                  <span className="text-gray-500">📎</span>
                  <span className="break-all">{row.phone_survey_audio_name || '錄音檔'}</span>
                </div>
                <audio src={row.phone_survey_audio_url} controls className="w-full" />
                <div className="flex gap-2">
                  <label className={`text-xs px-2 py-1 rounded border cursor-pointer ${uploading || isLocked ? 'opacity-50' : 'hover:bg-gray-50'}`}>
                    重新上傳
                    <input type="file" accept="audio/*" className="hidden" onChange={onFile} disabled={uploading || isLocked} />
                  </label>
                  {!isLocked && (
                    <button
                      onClick={onDeleteAudio}
                      disabled={deleting}
                      className="text-xs px-2 py-1 rounded border border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      {deleting ? '刪除中…' : '刪除錄音'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Step 2: 文字稿 */}
          {hasAudio && (
            <section>
              <div className="text-sm font-medium mb-2 flex items-center gap-2">
                ② 文字稿（電訪者 / 客戶）
                {status === 'transcribing' && (
                  <span className="text-xs text-amber-600">⏳ 轉錄中… (Whisper + Claude，約需 30~90 秒)</span>
                )}
                {status === 'done' && (
                  <span className="text-xs text-green-600">✓ 完成</span>
                )}
                {status === 'failed' && (
                  <span className="text-xs text-red-600">✗ 失敗</span>
                )}
              </div>
              {status === 'failed' && row.phone_survey_transcript_error && (
                <div className="px-3 py-2 rounded bg-red-50 text-red-700 text-xs border border-red-200 mb-2">
                  {row.phone_survey_transcript_error}
                </div>
              )}
              {status === 'done' && row.phone_survey_transcript && (
                <div>
                  <pre className="text-sm whitespace-pre-wrap bg-[#faf8f5] border border-[#e8ddd0] rounded p-3 max-h-72 overflow-y-auto">
                    {row.phone_survey_transcript}
                  </pre>
                  <button
                    onClick={() => setShowRawText(v => !v)}
                    className="text-xs text-gray-500 hover:underline mt-1"
                  >
                    {showRawText ? '收起說明' : '看不到電訪者/客戶標籤？'}
                  </button>
                  {showRawText && (
                    <p className="text-xs text-gray-500 mt-1">
                      講者標籤是用 Claude 從內容判斷的（非聲紋）。若 Anthropic API key 沒設定或回應失敗，會 fallback 為純文字稿。
                    </p>
                  )}
                </div>
              )}
              {status === 'transcribing' && (
                <div className="text-sm text-gray-500 italic">背景處理中，這個 modal 可以關閉，文字稿完成後重開查看即可。</div>
              )}
            </section>
          )}

          {/* Step 3: 分數 */}
          <section>
            <div className="text-sm font-medium mb-2">③ 電訪好評分數（0 ~ {EVAL.PHONE_MAX}）</div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={EVAL.PHONE_MAX}
                value={score}
                onChange={(e) => setScore(Math.max(0, Math.min(EVAL.PHONE_MAX, Number(e.target.value) || 0)))}
                disabled={!canSaveScore || isLocked}
                className="w-24 border rounded px-2 py-1 disabled:bg-gray-100"
              />
              <span className="text-xs text-gray-500">
                {!canSaveScore && '⚠️ 沒上傳錄音不能存分數'}
                {canSaveScore && status === 'transcribing' && '（仍可先存分數，不必等文字稿）'}
              </span>
            </div>
          </section>
        </div>

        <div className="px-5 py-3 border-t bg-gray-50 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-sm rounded border hover:bg-white">取消</button>
          {!isLocked && (
            <button
              onClick={onSaveScore}
              disabled={saving || (!canSaveScore && score > 0)}
              className="px-3 py-1.5 text-sm rounded text-white disabled:opacity-50"
              style={{ backgroundColor: '#8b6f4e' }}
            >
              {saving ? '儲存中…' : '存檔'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};


// ── 算分模式設定面板（super_admin 才看得到變更按鈕）─────────
const ScoringSettingsPanel: React.FC<{
  isSuperAdmin: boolean;
  settings: ServiceEvalScoringSettings | null;
  onChange: (s: ServiceEvalScoringSettings) => void;
}> = ({ isSuperAdmin, settings, onChange }) => {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const update = async (patch: Partial<ServiceEvalScoringSettings>) => {
    if (!isSuperAdmin) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await settingsApi.updateScoringSettings(patch);
      onChange(res.data);
    } catch (ex: any) {
      setErr(ex?.response?.data?.message || '更新失敗');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return null;

  return (
    <div className="bg-[#faf8f5] border border-[#e8ddd0] rounded-lg p-4">
      <div className="text-sm font-semibold mb-2" style={{ color: '#3d2b1f' }}>
        算分模式設定 {!isSuperAdmin && <span className="text-xs text-gray-400 ml-2">（只有 super_admin 能變更）</span>}
      </div>
      {err && <div className="text-xs text-red-600 mb-2">{err}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 計分模式 */}
        <div>
          <div className="text-xs text-gray-600 mb-1">人員評論率計分模式</div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => update({ scoring_mode: 'legacy' })}
              disabled={!isSuperAdmin || saving || settings.scoring_mode === 'legacy'}
              className={`flex-1 px-3 py-2 text-sm rounded border ${settings.scoring_mode === 'legacy' ? 'bg-[#8b6f4e] text-white border-[#8b6f4e]' : 'bg-white hover:bg-gray-50'} ${!isSuperAdmin ? 'opacity-60 cursor-not-allowed' : ''}`}
              title="(官網新增評價 ÷ 配鏡數) × 100，上限 60 分"
            >
              舊公式（評論率，上限 60 分）
            </button>
            <button
              type="button"
              onClick={() => update({ scoring_mode: 'screenshot' })}
              disabled={!isSuperAdmin || saving || settings.scoring_mode === 'screenshot'}
              className={`flex-1 px-3 py-2 text-sm rounded border ${settings.scoring_mode === 'screenshot' ? 'bg-[#8b6f4e] text-white border-[#8b6f4e]' : 'bg-white hover:bg-gray-50'} ${!isSuperAdmin ? 'opacity-60 cursor-not-allowed' : ''}`}
              title="員工自上傳 Google Map 評論截圖，達 20 則得 40 分"
            >
              新公式（截圖，20 則→40 分）
            </button>
          </div>
        </div>

        {/* Level 3 開關 */}
        <div>
          <div className="text-xs text-gray-600 mb-1">內容相似度比對（Level 3）</div>
          <button
            type="button"
            onClick={() => update({ level3_dedupe: !settings.level3_dedupe })}
            disabled={!isSuperAdmin || saving}
            className={`w-full px-3 py-2 text-sm rounded border ${settings.level3_dedupe ? 'bg-green-50 border-green-300 text-green-700' : 'bg-gray-50 border-gray-300 text-gray-600'} ${!isSuperAdmin ? 'opacity-60 cursor-not-allowed' : ''}`}
            title="比對截圖內容相似度，> 90% 視為可能重複（軟警告，不阻擋）"
          >
            {settings.level3_dedupe ? '✓ 啟用中' : '○ 已關閉'}
          </button>
        </div>
      </div>
    </div>
  );
};


// ── 公關抽查 Modal ─────────────────────────────────────────
interface InspectModalProps {
  serviceEvalId: string;
  employeeName: string;
  yearMonth: string;
  isLocked: boolean;
  onClose: () => void;
  onChange?: () => void;
}

const ScreenshotInspectModal: React.FC<InspectModalProps> = ({
  serviceEvalId, employeeName, yearMonth, isLocked, onClose, onChange,
}) => {
  const [list, setList] = useState<ReviewScreenshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'verified' | 'rejected' | 'awaiting_pick'>('all');

  const load = async () => {
    try {
      const res = await reviewScreenshotsApi.listForEvaluation(serviceEvalId);
      setList(res.data || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [serviceEvalId]);

  const override = async (id: string, status: 'verified' | 'rejected') => {
    let reason: string | undefined;
    if (status === 'rejected') {
      const r = prompt('強制拒絕原因（會記錄在 manual_reject_reason）？');
      if (!r) return;
      reason = r;
    } else {
      if (!confirm('強制標為通過？此筆將計入評鑑分數。')) return;
    }
    setBusyId(id);
    try {
      await reviewScreenshotsApi.manualOverride(id, status, reason);
      await load();
      onChange?.();
    } catch (ex: any) {
      alert(ex?.response?.data?.message || '操作失敗');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    if (!confirm('刪除這筆截圖？\n後端會把分數重算。')) return;
    setBusyId(id);
    try {
      await reviewScreenshotsApi.remove(id);
      await load();
      onChange?.();
    } catch (ex: any) {
      alert(ex?.response?.data?.message || '刪除失敗');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = list.filter(r => filter === 'all' || r.status === filter);
  const stats = {
    total: list.length,
    verified: list.filter(r => r.status === 'verified').length,
    rejected: list.filter(r => r.status === 'rejected').length,
    pending: list.filter(r => r.status === 'awaiting_pick' || r.status === 'pending' || r.status === 'needs_review').length,
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b flex items-start justify-between">
          <div>
            <div className="text-base font-semibold">抽查 — {employeeName}</div>
            <div className="text-xs text-gray-500">{yearMonth}　{isLocked && <span className="ml-1">🔒 已鎖定</span>}</div>
            <div className="text-xs text-gray-600 mt-1">
              共 {stats.total} 筆　通過 <span className="text-green-700 font-medium">{stats.verified}</span>　
              拒絕 <span className="text-red-700">{stats.rejected}</span>　
              處理中 <span className="text-amber-700">{stats.pending}</span>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-lg">✕</button>
        </div>

        <div className="px-5 py-2 border-b bg-gray-50 flex gap-2 text-xs">
          {(['all', 'verified', 'rejected', 'awaiting_pick'] as const).map(k => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`px-2 py-1 rounded ${filter === k ? 'bg-[#8b6f4e] text-white' : 'bg-white border hover:bg-gray-100'}`}
            >
              {k === 'all' ? `全部 (${stats.total})` : k === 'verified' ? `通過 (${stats.verified})` : k === 'rejected' ? `拒絕 (${stats.rejected})` : `處理中 (${stats.pending})`}
            </button>
          ))}
        </div>

        <div className="px-5 py-4 overflow-y-auto flex-1 space-y-3">
          {loading ? (
            <div className="text-center text-gray-400 text-sm">載入中…</div>
          ) : filtered.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-10">
              {filter === 'all' ? '這個月還沒有任何上傳' : '沒有符合此篩選的紀錄'}
            </div>
          ) : (
            filtered.map(r => (
              <InspectRow
                key={r.id}
                row={r}
                isLocked={isLocked}
                busy={busyId === r.id}
                onApprove={() => override(r.id, 'verified')}
                onReject={() => override(r.id, 'rejected')}
                onDelete={() => remove(r.id)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
};

const InspectRow: React.FC<{
  row: ReviewScreenshot;
  isLocked: boolean;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onDelete: () => void;
}> = ({ row, isLocked, busy, onApprove, onReject, onDelete }) => {
  const statusColor =
    row.status === 'verified' ? 'bg-green-100 text-green-700' :
    row.status === 'rejected' ? 'bg-red-100 text-red-700' :
    row.status === 'awaiting_pick' ? 'bg-amber-100 text-amber-700' :
    'bg-gray-100 text-gray-700';

  return (
    <div className="border rounded-lg p-3 bg-white">
      <div className="flex gap-3">
        {row.image_url ? (
          <a href={row.image_url} target="_blank" rel="noopener noreferrer" className="flex-shrink-0">
            <img src={row.image_url} alt="" className="w-24 h-24 object-cover rounded border" />
          </a>
        ) : (
          <div className="w-24 h-24 flex-shrink-0 rounded border bg-gray-100 flex items-center justify-center text-xs text-gray-400 text-center">
            {row.image_purged_at ? '7 天前\n圖已清' : '無圖'}
          </div>
        )}

        <div className="flex-1 min-w-0 text-sm">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-xs px-2 py-0.5 rounded ${statusColor}`}>
              {row.status === 'verified' ? '✓ 通過' :
               row.status === 'rejected' ? '✗ 拒絕' :
               row.status === 'awaiting_pick' ? '⚠️ 等員工選' :
               row.status === 'pending' ? '⏳ 處理中' :
               row.status === 'needs_review' ? '👁️ 待覆核' : row.status}
            </span>
            {row.manual_status && (
              <span className="text-xs px-2 py-0.5 rounded bg-purple-100 text-purple-700">
                公關覆核
              </span>
            )}
            {row.reviewer_name && <span className="font-medium">{row.reviewer_name}</span>}
            {row.star_count != null && (
              <span className="text-xs">{starStr(row.star_count)}</span>
            )}
            {row.posted_relative_time && (
              <span className="text-xs text-gray-400">{row.posted_relative_time}</span>
            )}
            {row.has_new_badge && (
              <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">新</span>
            )}
            {row.ai_confidence != null && (
              <span className="text-xs text-gray-400">AI 信心 {Math.round((row.ai_confidence as number) * 100)}%</span>
            )}
            {row.ai_suspicious_score != null && row.ai_suspicious_score >= 0.5 && (
              <span
                className="text-xs px-2 py-0.5 rounded font-medium"
                style={{ backgroundColor: '#fee2e2', color: '#b91c1c' }}
                title={row.ai_suspicious_reasons?.join(' / ') || 'AI 判定疑似生成/合成'}
              >
                🚨 AI 疑似 {Math.round((row.ai_suspicious_score as number) * 100)}%
              </span>
            )}
            {row.exif_suspicion?.category === 'high_suspicion' && (
              <span className="text-xs px-2 py-0.5 rounded font-medium"
                style={{ backgroundColor: '#7c1d1d', color: '#fff' }}
                title={row.exif_suspicion.reasons?.join(' / ')}>
                🧬 EXIF: AI 工具
              </span>
            )}
            {row.exif_suspicion?.category === 'suspicious' && (
              <span className="text-xs px-2 py-0.5 rounded font-medium"
                style={{ backgroundColor: '#fef3c7', color: '#92400e' }}
                title={row.exif_suspicion.reasons?.join(' / ')}>
                🧬 EXIF: 編輯過
              </span>
            )}
            {row.exif_suspicion?.category === 'clean' && (
              <span className="text-xs px-2 py-0.5 rounded"
                style={{ backgroundColor: '#d1fae5', color: '#065f46' }}
                title={row.exif_suspicion.reasons?.join(' / ')}>
                🧬 EXIF: 手機截圖
              </span>
            )}
          </div>

          {row.ai_suspicious_score != null && row.ai_suspicious_score >= 0.5 && row.ai_suspicious_reasons && row.ai_suspicious_reasons.length > 0 && (
            <div className="text-xs mt-1 rounded px-2 py-1"
              style={{ backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}>
              <div className="font-semibold">🚨 AI 疑似造假理由：</div>
              <ul className="list-disc list-inside">
                {row.ai_suspicious_reasons.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
          )}

          {row.store_name && (
            <div className="text-xs text-gray-500 mt-1">店名：{row.store_name}</div>
          )}

          {row.content && (
            <div className="text-xs text-gray-700 mt-1 whitespace-pre-wrap line-clamp-3">{row.content}</div>
          )}

          {row.google_check && (
            <div className={`text-xs mt-1 font-medium ${row.google_check.status === 'found' ? 'text-green-700' : 'text-red-600'}`}>
              {row.google_check.status === 'found'
                ? `✅ Google 上查得到${row.google_check.publish_time ? '（' + new Date(row.google_check.publish_time).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' }) + ' 留言）' : ''}`
                : row.google_check.status === 'duplicate'
                  ? `❌ 這則 Google 評論（${row.google_check.google_name || ''}）已被其他截圖用過，不重複計算`
                  : `❌ Google 上查不到，不列入計算（已查 ${row.google_check.tries || 1} 次，3 天內每小時自動重查）`}
            </div>
          )}
          {row.status === 'rejected' && row.reject_reason && (
            <div className="text-xs text-red-600 mt-1.5">✗ {row.reject_reason}</div>
          )}

          {row.warnings && row.warnings.length > 0 && (
            <div className="text-xs text-amber-700 mt-1.5 space-y-0.5">
              {row.warnings.map((w, i) => (
                <div key={i}>⚠️ {w.message}</div>
              ))}
            </div>
          )}

          <div className="text-xs text-gray-400 mt-2">
            上傳於 {row.created_at ? new Date(row.created_at).toLocaleString('zh-TW') : '-'}
            {row.reviewed_by && <span className="ml-2">公關覆核：{row.reviewed_by}</span>}
          </div>
        </div>

        {!isLocked && (
          <div className="flex flex-col gap-1 flex-shrink-0">
            {row.status !== 'verified' && (
              <button
                disabled={busy}
                onClick={onApprove}
                className="text-xs px-2 py-1 rounded bg-green-600 hover:bg-green-700 text-white disabled:opacity-50"
              >
                ✓ 強制通過
              </button>
            )}
            {row.status !== 'rejected' && (
              <button
                disabled={busy}
                onClick={onReject}
                className="text-xs px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
              >
                ✗ 強制拒絕
              </button>
            )}
            <button
              disabled={busy}
              onClick={onDelete}
              className="text-xs px-2 py-1 rounded border border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              刪除
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ServiceEvaluationPage;
