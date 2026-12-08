import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// 請求攔截器 - 加入 token
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// 回應攔截器
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const isLoginEndpoint = error.config?.url?.includes('/auth/login');
      const isOnLoginPage = window.location.pathname === '/login';

      if (!isLoginEndpoint) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');

        if (isOnLoginPage) {
          // 已在登入頁（例如帶著 app_number 的自動登入 URL）
          // → 只清 token，不跳頁，保留 URL params 讓 AutoLogin 繼續執行
        } else {
          // 在其他頁面 token 過期 → 跳回登入頁
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authApi = {
  login: (data: { app_number: string }) => api.post('/auth/login', data),
  getMe: () => api.get('/auth/me'),
  getUsers: () => api.get('/auth/users'),
  createUser: (data: any) => api.post('/auth/users', data),
  updateUser: (id: string, data: any) => api.put(`/auth/users/${id}`, data),
  deleteUser: (id: string) => api.delete(`/auth/users/${id}`),
  bulkCreateFromEmployees: () => api.post('/auth/users/bulk-create-from-employees', {}),
  getLoginStats: (params: { from: string; to: string }) =>
    api.get('/auth/login-stats', { params }),
  getLoginActivity: (params: { keyword?: string; page?: number; page_size?: number }) =>
    api.get('/auth/login-activity', { params }),
};

// Employee Sync API
export const syncApi = {
  syncAll: () => api.post('/employee-sync/all', {}),
  getStats: () => api.get('/employee-sync/stats'),
};

// Employees API
export const employeesApi = {
  search: (params?: any) => api.get('/employees', { params }),
  getStats: () => api.get('/employees/stats'),
  getById: (id: string) => api.get(`/employees/${id}`),
  setServiceEvalFlag: (id: string, needs: boolean) =>
    api.patch(`/employees/${id}/service-eval-flag`, { needs }),
};

// Reviews API
export const reviewsApi = {
  create: (data: any) => api.post('/reviews', data),
  search: (params?: any) => api.get('/reviews', { params }),
  getStats: () => api.get('/reviews/stats'),
  getById: (id: string) => api.get(`/reviews/${id}`),
  getByToken: (token: string) => api.get(`/reviews/token/${token}`),
  getResponses: (id: string) => api.get(`/reviews/${id}/responses`),
  respond: (token: string, content: string) =>
    api.post(`/reviews/token/${token}/respond`, { content }),
  submitResponse: (token: string, data: { content: string; employee_name?: string }) =>
    api.post(`/reviews/token/${token}/respond`, data),
  addReviewerResponse: (id: string, content: string, reviewerName: string) =>
    api.post(`/reviews/${id}/reviewer-response`, { content, reviewer_name: reviewerName }),
  aiReplyDraft: (content: string, tone?: string) =>
    api.post<{ draft: string }>('/reviews/ai-reply-draft', { content, tone }),
  listReplyTemplates: () => api.get('/reviews/reply-templates'),
  createReplyTemplate: (data: { name: string; tone?: string; content: string; created_by?: string }) =>
    api.post('/reviews/reply-templates', data),
  deleteReplyTemplate: (id: string) => api.delete(`/reviews/reply-templates/${id}`),
  close: (id: string, closeNote?: string, closeReason?: 'normal' | 'wash_failed' | 'wash_completed') =>
    api.post(`/reviews/${id}/close`, { close_note: closeNote, close_reason: closeReason }),
  excludeFromStats: (id: string, body: { exclude: boolean; reason?: string; by_name?: string }) =>
    api.post(`/reviews/${id}/exclude-from-stats`, body),
  transfer: (id: string, body: { to_employee_id: string; by_employee_id?: string; by_name?: string; is_pr?: boolean }) =>
    api.post(`/reviews/${id}/transfer`, body),
  submitImprovement: (id: string, note: string, files: File[], improvementBy: string) => {
    const fd = new FormData();
    if (note) fd.append('note', note);
    if (improvementBy) fd.append('improvement_by', improvementBy);
    (files || []).forEach((f) => fd.append('images', f));
    return api.post(`/reviews/${id}/improvement`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  delete: (id: string) => api.delete(`/reviews/${id}`),
};

// Wash (洗評論) API
export const washApi = {
  get: (reviewId: string) => api.get(`/reviews/${reviewId}/wash-task`),
  create: (reviewId: string, data: { required_count: number; deadline: string }, createdBy?: string) =>
    api.post(`/reviews/${reviewId}/wash-task`, data, { params: createdBy ? { createdBy } : undefined }),
  updateDeadline: (reviewId: string, deadline: string) =>
    api.patch(`/reviews/${reviewId}/wash-task`, { deadline }),
  uploadImage: (reviewId: string, slotIndex: number, imageUrl: string, uploadedBy?: string) =>
    api.post(`/reviews/${reviewId}/wash-task/uploads/${slotIndex}`, { image_url: imageUrl }, { params: uploadedBy ? { uploadedBy } : undefined }),
  approve: (reviewId: string, slotIndex: number, reviewedBy?: string) =>
    api.post(`/reviews/${reviewId}/wash-task/uploads/${slotIndex}/approve`, {}, { params: reviewedBy ? { reviewedBy } : undefined }),
  reject: (reviewId: string, slotIndex: number, rejectReason?: string, reviewedBy?: string) =>
    api.post(`/reviews/${reviewId}/wash-task/uploads/${slotIndex}/reject`, { reject_reason: rejectReason }, { params: reviewedBy ? { reviewedBy } : undefined }),
};


// Alerts API
export const alertsApi = {
  getRules: () => api.get('/alerts/rules'),
  getRuleById: (id: string) => api.get(`/alerts/rules/${id}`),
  createRule: (data: any) => api.post('/alerts/rules', data),
  updateRule: (id: string, data: any) => api.put(`/alerts/rules/${id}`, data),
  deleteRule: (id: string) => api.delete(`/alerts/rules/${id}`),
  getLogs: (limit?: number) => api.get('/alerts/logs', { params: { limit } }),
  getLogsByEmployee: (employeeId: string) => api.get(`/alerts/logs/employee/${employeeId}`),
  getManagers: () => api.get('/alerts/managers'),
  createManager: (data: any) => api.post('/alerts/managers', data),
  updateManager: (id: string, data: any) => api.put(`/alerts/managers/${id}`, data),
  deleteManager: (id: string) => api.delete(`/alerts/managers/${id}`),
};

// Categories API
export const categoriesApi = {
  getAll: (includeInactive = false) => api.get('/categories', { params: { include_inactive: includeInactive } }),
  getById: (id: string) => api.get(`/categories/${id}`),
  create: (data: any) => api.post('/categories', data),
  update: (id: string, data: any) => api.put(`/categories/${id}`, data),
  delete: (id: string) => api.delete(`/categories/${id}`),
};

// Uploads API
export const uploadsApi = {
  uploadForReview: (reviewId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));
    return api.post(`/uploads/review/${reviewId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  uploadForWash: (reviewId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));
    return api.post(`/uploads/review/${reviewId}/wash`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  uploadForResponse: (reviewId: string, files: File[], uploadBy: 'reviewer' | 'employee' = 'employee') => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));
    return api.post(`/uploads/response/${reviewId}`, formData, {
      headers: { 
        'Content-Type': 'multipart/form-data',
        'x-upload-by': uploadBy,
      },
    });
  },
  getByReviewId: (reviewId: string) => api.get(`/uploads/review/${reviewId}`),
  delete: (id: string) => api.delete(`/uploads/${id}`),
  uploadForFeedback: (feedbackId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));
    return api.post(`/uploads/feedback/${feedbackId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  getByFeedbackId: (feedbackId: string) => api.get(`/uploads/feedback/${feedbackId}`),
  deleteFeedbackAttachment: (id: string) => api.delete(`/uploads/feedback-attachment/${id}`),

  // 訪談錄音檔
  uploadForInterview: (recordId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach(file => formData.append('files', file));
    return api.post<{ audios: { url: string; name: string; size: number; mime: string; created_at: string }[] }>(
      `/uploads/interview/${recordId}/audio`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
  },
  deleteInterviewAudio: (recordId: string, audioUrl: string) =>
    api.delete(`/uploads/interview/${recordId}/audio`, {
      headers: { 'x-audio-url': audioUrl },
    }),
};

// Feedback Sources API（回報來源，回報與客服紀錄共用）
export const feedbackSourcesApi = {
  getAll: (includeInactive = false) =>
    api.get('/feedback-sources', { params: { include_inactive: includeInactive } }),
  create: (data: { name: string; value: string; sort_order?: number }) =>
    api.post('/feedback-sources', data),
  update: (id: string, data: any) => api.put(`/feedback-sources/${id}`, data),
  delete: (id: string) => api.delete(`/feedback-sources/${id}`),
};

// Feedback Categories API
export const feedbackCategoriesApi = {
  getAll: (includeInactive = false) =>
    api.get('/feedback-categories', { params: { include_inactive: includeInactive } }),
  getById: (id: string) => api.get(`/feedback-categories/${id}`),
  create: (data: any) => api.post('/feedback-categories', data),
  update: (id: string, data: any) => api.put(`/feedback-categories/${id}`, data),
  delete: (id: string) => api.delete(`/feedback-categories/${id}`),
};

// Customer Sync API
export const customerSyncApi = {
  syncAll: () => api.post('/customer-sync/sync-all', {}),
  syncIncremental: (days = 3) => api.post(`/customer-sync/sync-incremental?days=${days}`, {}),
  getStatus: () => api.get('/customer-sync/status'),
};

// Customer Feedback API
export const feedbackApi = {
  lookupCustomer: (params: any) => api.post('/customer-feedback/lookup-customer', params),
  getStats: () => api.get('/customer-feedback/stats'),
  search: (params?: any) => api.get('/customer-feedback', { params }),
  getById: (id: string) => api.get(`/customer-feedback/${id}`),
  create: (data: any) => api.post('/customer-feedback', data),
  update: (id: string, data: any) => api.put(`/customer-feedback/${id}`, data),
  addRecord: (id: string, data: any) => api.post(`/customer-feedback/${id}/records`, data),
  sendSms: (id: string, data: { message?: string; sender_name?: string }) =>
    api.post(`/customer-feedback/${id}/send-sms`, data),
  notifyEmployee: (id: string) => api.post(`/customer-feedback/${id}/notify-employee`, {}),
  resolve: (id: string, data: { resolve_detail: string; resolver_name: string }) =>
    api.post(`/customer-feedback/${id}/resolve`, data),
  closeCase: (id: string, data: { close_note: string; closer_name: string; close_notify?: boolean; close_notify_method?: 'sms' | 'line'; close_notify_message?: string; close_tags?: string[] }) =>
    api.post(`/customer-feedback/${id}/close-case`, data),
  sendCloseNotify: (id: string, data: { method: 'line' | 'sms'; message: string; sender_name: string }) =>
    api.post(`/customer-feedback/${id}/close-notify`, data),
  addRelation: (id: string, data: {
    employee_id?: string;
    employee_name: string;
    employee_app_number?: string;
    employee_store?: string;
    relation_reason: string;
    created_by?: string;
  }) => api.post(`/customer-feedback/${id}/relations`, data),
  removeRelation: (id: string, relationId: string, operatorName?: string) =>
    api.delete(`/customer-feedback/${id}/relations/${relationId}`, { data: { operator_name: operatorName } }),
  delete: (id: string) => api.delete(`/customer-feedback/${id}`),
  // 員工：查看自己被指派的未結案案件
  getMyAssigned: (employeeId: string) =>
    api.get(`/customer-feedback/my-assigned`, { params: { employee_id: employeeId } }),
  // 員工：新增處理紀錄 + 可標記處理完成
  employeeUpdate: (id: string, data: {
    content: string;
    employee_name: string;
    employee_id?: string;
    mark_resolved?: boolean;
  }) => api.post(`/customer-feedback/${id}/employee-update`, data),
  // 結案標籤管理
  getTags: () => api.get('/customer-feedback/tags'),
  createTag: (data: { name: string; color?: string; description?: string }) =>
    api.post('/customer-feedback/tags', data),
  updateTag: (tagId: string, data: { name?: string; color?: string; description?: string }) =>
    api.put(`/customer-feedback/tags/${tagId}`, data),
  deleteTag: (tagId: string) => api.delete(`/customer-feedback/tags/${tagId}`),
  // 公關部應急能力分析
  getPrCapability: (from?: string, to?: string) =>
    api.get('/customer-feedback/pr-capability', { params: { from, to } }),
};

// Interviews API（訪談紀錄）
export const interviewsApi = {
  // 題目
  listItems: (month?: string, includeInactive = false) =>
    api.get('/interviews/items', { params: { month, include_inactive: includeInactive } }),
  listItemMonths: () => api.get<string[]>('/interviews/items/months'),
  createItem: (data: { month: string; title: string; description?: string; item_type?: 'text' | 'scale_1_5'; sort_order?: number }) =>
    api.post('/interviews/items', data),
  updateItem: (id: string, data: any) => api.put(`/interviews/items/${id}`, data),
  deleteItem: (id: string) => api.delete(`/interviews/items/${id}`),
  copyMonth: (data: { from_month: string; to_month: string }) =>
    api.post('/interviews/items/copy', data),

  // 紀錄
  listRecords: (params?: { employee_id?: string; month?: string; limit?: number; offset?: number }) =>
    api.get('/interviews/records', { params }),
  getRecord: (id: string) => api.get(`/interviews/records/${id}`),
  createRecord: (data: any, createdBy?: string) =>
    api.post('/interviews/records', data, { params: createdBy ? { createdBy } : undefined }),
  updateRecord: (id: string, data: any) => api.put(`/interviews/records/${id}`, data),
  deleteRecord: (id: string) => api.delete(`/interviews/records/${id}`),

  // 員工跨月總結
  employeeSummary: (employeeId: string) =>
    api.get(`/interviews/employees/${employeeId}/summary`),

  // AI 分析
  aiAnalyzeRecord: (id: string) =>
    api.post<{ ai_summary: string }>(`/interviews/records/${id}/ai-analyze`, {}),
  aiAnalyzeEmployee: (employeeId: string) =>
    api.post<{ ai_summary: string }>(`/interviews/employees/${employeeId}/ai-analyze`, {}),
  aiAnalyzeMonth: (month: string) =>
    api.post<{ ai_summary: string }>(`/interviews/months/${month}/ai-analyze`, {}),

  // AI 人員分析 + 對談（讀員工所有評價做訪談前 briefing）
  runEmployeeAnalysis: (id: string) =>
    api.post<{ employee_analysis: string; analysis_generated_at: string }>(`/interviews/records/${id}/employee-analysis`, {}),
  appendAnalysisChat: (id: string, message: string) =>
    api.post<{ chat: { role: 'user' | 'assistant'; content: string; created_at: string }[] }>(`/interviews/records/${id}/analysis-chat`, { message }),
  resetAnalysisChat: (id: string) =>
    api.delete(`/interviews/records/${id}/analysis-chat`),

  // Whisper 轉錄
  transcribeAudio: (recordId: string, url: string) =>
    api.post<{ transcript: string }>(`/interviews/records/${recordId}/audio/transcribe`, { url }),

  // Claude 區分講者
  diarizeAudio: (recordId: string, url: string, interviewerRole = '主管', intervieweeRole = '員工') =>
    api.post<{ transcript_diarized: string }>(`/interviews/records/${recordId}/audio/diarize`, {
      url,
      interviewer_role: interviewerRole,
      interviewee_role: intervieweeRole,
    }),

  // 儲存人工編輯/一鍵對調後的區分逐字稿
  saveDiarized: (recordId: string, url: string, transcriptDiarized: string) =>
    api.post<{ transcript_diarized: string }>(`/interviews/records/${recordId}/audio/diarize-save`, {
      url,
      transcript_diarized: transcriptDiarized,
    }),

  // 確認主客順序後存入逐字稿庫
  saveTranscript: (payload: any) =>
    api.post('/interviews/transcripts', payload),
};

// Analytics API
export const analyticsApi = {
  getSummary: (from?: string, to?: string) =>
    api.get('/analytics/summary', { params: { from, to } }),
  getAiSuggestions: (summary: any) =>
    api.post('/analytics/ai-suggest', { summary }),
};

// Service Records API

// Service Evaluation (服務評鑑) API
export const serviceEvaluationApi = {
  listByMonth: (yearMonth: string) =>
    api.get('/service-evaluations', { params: { year_month: yearMonth } }),
  overview: (yearMonth: string) =>
    api.get('/service-evaluations/overview', { params: { year_month: yearMonth } }),
  getById: (id: string) => api.get(`/service-evaluations/${id}`),
  byEmployee: (employeeId: string) => api.get(`/service-evaluations/employee/${employeeId}`),
  create: (data: { employee_id: string; year_month: string; glasses_count?: number }, createdBy?: string) =>
    api.post('/service-evaluations', data, { params: createdBy ? { createdBy } : undefined }),
  update: (id: string, data: Record<string, unknown>) =>
    api.patch(`/service-evaluations/${id}`, data),
  recalc: (id: string) => api.post(`/service-evaluations/${id}/recalc`, {}),
  syncGlasses: (yearMonth: string) =>
    api.post('/service-evaluations/sync-glasses', {}, {
      params: { year_month: yearMonth },
      timeout: 120000, // E0123 整月掃描較久
    }),
  takeSnapshot: (snapshotYm?: string) =>
    api.post('/service-evaluations/take-snapshot', {}, {
      params: snapshotYm ? { snapshot_ym: snapshotYm } : undefined,
      timeout: 180000, // 逐一打 API 取每位人員評價數
    }),
  syncWebsiteReviews: (yearMonth: string) =>
    api.post('/service-evaluations/sync-website-reviews', {}, {
      params: { year_month: yearMonth },
      timeout: 180000,
    }),
  remove: (id: string) => api.delete(`/service-evaluations/${id}`),
  openMonth: (yearMonth: string, createdBy?: string) =>
    api.post('/service-evaluations/open-month', {}, { params: { year_month: yearMonth, createdBy } }),
  syncMonth: (yearMonth: string) =>
    api.post('/service-evaluations/sync-month', {}, { params: { year_month: yearMonth }, timeout: 180000 }),
  lockMonth: (yearMonth: string, lockedBy?: string) =>
    api.post('/service-evaluations/lock-month', {}, { params: { year_month: yearMonth, lockedBy } }),
  unlockMonth: (yearMonth: string) =>
    api.post('/service-evaluations/unlock-month', {}, { params: { year_month: yearMonth } }),

  syncMarketAudits: (yearMonth?: string) =>
    api.post('/service-evaluations/sync-market-audits', {}, {
      params: yearMonth ? { year_month: yearMonth } : undefined,
      timeout: 60000,
    }),
  getPendingWash: (yearMonth: string) =>
    api.get('/service-evaluations/pending-wash', { params: { year_month: yearMonth } }),

  // 電訪好評 — 錄音 + 文字稿
  uploadPhoneSurveyAudio: (id: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/service-evaluations/${id}/phone-survey-audio`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    });
  },
  getPhoneSurveyAudio: (id: string) =>
    api.get(`/service-evaluations/${id}/phone-survey-audio`),
  deletePhoneSurveyAudio: (id: string) =>
    api.delete(`/service-evaluations/${id}/phone-survey-audio`),
};

// ── 評論截圖 + 系統設定 ──────────────────────────────────
export const reviewScreenshotsApi = {
  listForEvaluation: (serviceEvalId: string) =>
    api.get(`/service-evaluations/${serviceEvalId}/review-screenshots`),
  upload: (serviceEvalId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post(`/service-evaluations/${serviceEvalId}/review-screenshots`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    });
  },
  pick: (id: string, index: number) =>
    api.patch(`/review-screenshots/${id}/pick`, { index }),
  remove: (id: string) =>
    api.delete(`/review-screenshots/${id}`),
  manualOverride: (id: string, status: 'verified' | 'rejected', reason?: string) =>
    api.patch(`/review-screenshots/${id}/manual-override`, { status, reason }),
  getInbox: (yearMonth?: string) =>
    api.get('/review-screenshots/inbox', { params: yearMonth ? { year_month: yearMonth } : undefined }),
  anomalyReport: (yearMonth?: string) =>
    api.get('/review-screenshots/anomaly-report', { params: yearMonth ? { year_month: yearMonth } : undefined }),
  submitAppeal: (id: string, reason: string) =>
    api.post(`/review-screenshots/${id}/appeal`, { reason }),
  listAppeals: (status?: 'pending' | 'approved' | 'denied') =>
    api.get('/review-screenshots/appeals', { params: status ? { status } : undefined }),
  getAppealDetail: (id: string) =>
    api.get(`/review-screenshots/${id}/appeal-detail`),
  handleAppeal: (id: string, decision: 'approved' | 'denied', note?: string) =>
    api.post(`/review-screenshots/${id}/appeal/handle`, { decision, note }),
  listRejectedNotAppealed: (params?: { kind?: string; since?: string; until?: string; limit?: number }) =>
    api.get('/review-screenshots/rejected-not-appealed', { params }),
  countRejectedNotAppealed: () =>
    api.get('/review-screenshots/rejected-not-appealed/count'),
};

export const settingsApi = {
  storeProxyHandlers: () => api.get('/public/service-evaluations/store-proxy-handlers'),
  roleHints: (ym: string) => api.get('/public/service-evaluations/role-hints', { params: { ym } }),
  getScoringSettings: () =>
    api.get('/settings/service-eval-scoring'),
  updateScoringSettings: (patch: { scoring_mode?: 'legacy' | 'screenshot'; level3_dedupe?: boolean }) =>
    api.patch('/settings/service-eval-scoring', patch),
};

// Google Places 官方評論白名單管理
export const googlePlacesApi = {
  listStores: () => api.get('/google-places/stores'),
  reviewStats: (from: string, to: string) => api.get('/google-places/review-stats', { params: { from, to } }),
  editWatch: () => api.get('/google-places/edit-watch'),
  search: (q: string) => api.get('/google-places/search', { params: { q } }),
  setPlaceId: (storeId: string, placeId: string) =>
    api.post(`/google-places/stores/${storeId}/place-id`, { place_id: placeId }),
  clearPlaceId: (storeId: string) =>
    api.delete(`/google-places/stores/${storeId}/place-id`),
  syncStore: (storeId: string) =>
    api.post(`/google-places/stores/${storeId}/sync`, {}),
  syncAll: () => api.post('/google-places/sync-all', {}),
  listNegativeAlerts: (status?: 'new' | 'handled' | 'ignored') =>
    api.get('/google-places/negative-alerts', { params: status ? { status } : undefined }),
  handleNegativeAlert: (id: string, status: 'handled' | 'ignored', note?: string) =>
    api.post(`/google-places/negative-alerts/${id}/handle`, { status, note }),
  testNotify: () => api.post('/google-places/test-notify', {}),
};

export default api;