'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Profile } from '@/types';
import DashboardHeader from '@/components/DashboardHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Users, Search, Loader2, CheckCircle2, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface KOCStaffMapping {
  creatorId: string;
  creatorName: string;
  /** Set only when every video of the KOC belongs to the same staff. */
  assignedUserId: string | null;
  /** Distinct staff assigned to at least one video of the KOC. */
  assignedUserIds: string[];
  unassignedCount: number;
  videoCount: number;
  totalGMV: number;
}

interface KOCVideo {
  videoId: string;
  videoTitle: string | null;
  publishedAt: string | null;
  productName: string | null;
  assignedUserId: string | null;
  gmv: number;
}

type RpcRow = {
  creator_id: string;
  creator_name: string | null;
  assigned_user_id: string | null;
  assigned_user_ids?: string[] | null;
  unassigned_count?: number | null;
  video_count: number;
  total_gmv: number;
  total_count: number;
};

type VideoRpcRow = {
  video_id: string;
  video_title: string | null;
  published_at: string | null;
  product_name: string | null;
  assigned_user_id: string | null;
  gmv: number;
};

type VideoListState = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; videos: KOCVideo[] };

const SEARCH_DEBOUNCE_MS = 300;
const MIXED_VALUE = '__mixed__';

/** Recompute KOC-level assignment fields from its full video list. */
function summarizeVideos(videos: KOCVideo[]) {
  const ids = Array.from(new Set(videos.map(v => v.assignedUserId).filter((x): x is string => !!x)));
  const unassignedCount = videos.filter(v => !v.assignedUserId).length;
  return {
    assignedUserIds: ids,
    unassignedCount,
    assignedUserId: unassignedCount === 0 && ids.length === 1 ? ids[0] : null,
  };
}

export default function KOCMappingPage() {
  const [mappings, setMappings] = useState<KOCStaffMapping[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [msg, setMsg] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [videoLists, setVideoLists] = useState<Record<string, VideoListState>>({});

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchTerm]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, pageSize]);

  useEffect(() => {
    fetchStaff();
  }, []);

  useEffect(() => {
    fetchMappings();
  }, [page, pageSize, debouncedSearch]);

  async function fetchStaff() {
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('*')
      .in('role', ['admin', 'leader_booking', 'staff_booking'])
      .eq('is_active', true);
    if (error) {
      setMsg({ type: 'error', text: 'Lỗi tải danh sách nhân viên: ' + error.message });
      return;
    }
    setStaff(profiles || []);
  }

  async function fetchMappings() {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_koc_mappings_summary', {
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
        p_search: debouncedSearch || null,
      });
      if (error) throw error;

      const rows = (data ?? []) as RpcRow[];
      setMappings(
        rows.map((r) => {
          // Fallback keeps the page working if the per-video migration is not applied yet.
          const ids = r.assigned_user_ids ?? (r.assigned_user_id ? [r.assigned_user_id] : []);
          return {
            creatorId: r.creator_id,
            creatorName: r.creator_name || 'N/A',
            assignedUserId: r.assigned_user_id,
            assignedUserIds: ids,
            unassignedCount: Number(r.unassigned_count) || 0,
            videoCount: Number(r.video_count) || 0,
            totalGMV: Number(r.total_gmv) || 0,
          };
        })
      );
      setTotalCount(rows.length > 0 ? Number(rows[0].total_count) || 0 : 0);
      setExpanded(new Set());
      setVideoLists({});
    } catch (err: any) {
      setMsg({ type: 'error', text: 'Lỗi tải dữ liệu: ' + err.message });
    } finally {
      setLoading(false);
    }
  }

  function flash(type: 'success' | 'error', text: string) {
    setMsg({ type, text });
    if (type === 'success') setTimeout(() => setMsg(null), 3000);
  }

  async function fetchVideos(creatorId: string) {
    setVideoLists(prev => ({ ...prev, [creatorId]: { status: 'loading' } }));
    const { data, error } = await supabase.rpc('get_koc_videos_for_mapping', { p_creator_id: creatorId });
    if (error) {
      setVideoLists(prev => ({ ...prev, [creatorId]: { status: 'error', error: error.message } }));
      return;
    }
    const videos = ((data ?? []) as VideoRpcRow[]).map(r => ({
      videoId: r.video_id,
      videoTitle: r.video_title,
      publishedAt: r.published_at,
      productName: r.product_name,
      assignedUserId: r.assigned_user_id,
      gmv: Number(r.gmv) || 0,
    }));
    setVideoLists(prev => ({ ...prev, [creatorId]: { status: 'ready', videos } }));
  }

  function toggleExpand(creatorId: string) {
    const willOpen = !expanded.has(creatorId);
    setExpanded(prev => {
      const next = new Set(prev);
      if (willOpen) next.add(creatorId); else next.delete(creatorId);
      return next;
    });
    if (willOpen && videoLists[creatorId]?.status !== 'ready') fetchVideos(creatorId);
  }

  /** Apply a change to the cached video list of a KOC and re-derive its summary. */
  function applyVideoChange(creatorId: string, change: (v: KOCVideo) => KOCVideo, fallback: Partial<KOCStaffMapping>) {
    const list = videoLists[creatorId];
    if (list?.status === 'ready') {
      const videos = list.videos.map(change);
      setVideoLists(prev => ({ ...prev, [creatorId]: { status: 'ready', videos } }));
      const summary = summarizeVideos(videos);
      setMappings(prev => prev.map(m => (m.creatorId === creatorId ? { ...m, ...summary } : m)));
    } else {
      setMappings(prev => prev.map(m => (m.creatorId === creatorId ? { ...m, ...fallback } : m)));
    }
  }

  /** Assign every video of a KOC to one staff (overwrites existing assignees). */
  async function handleAssignAll(m: KOCStaffMapping, userId: string) {
    if (m.creatorId === 'unknown' || userId === MIXED_VALUE) return;
    const newId = userId === 'none' ? null : userId;
    const others = m.assignedUserIds.filter(id => id !== newId);
    if (others.length > 0) {
      const names = others.map(id => staffName(id)).join(', ');
      const ok = window.confirm(
        `KOC "${m.creatorName}" đang có video thuộc: ${names}.\n` +
        `Gán TẤT CẢ ${m.videoCount} video cho "${newId ? staffName(newId) : 'Chưa phân bổ'}" sẽ ghi đè các phân bổ này. Tiếp tục?`
      );
      if (!ok) return;
    }
    setSaving(m.creatorId);
    try {
      const { error } = await supabase
        .from('videos')
        .update({ assigned_user_id: newId })
        .eq('creator_id', m.creatorId)
        .eq('source_type', 'koc');
      if (error) throw error;
      applyVideoChange(m.creatorId, v => ({ ...v, assignedUserId: newId }), {
        assignedUserId: newId,
        assignedUserIds: newId ? [newId] : [],
        unassignedCount: newId ? 0 : m.videoCount,
      });
      flash('success', 'Đã gán tất cả video của KOC!');
    } catch (err: any) {
      flash('error', 'Lỗi khi lưu: ' + err.message);
    } finally {
      setSaving(null);
    }
  }

  /** Assign only the not-yet-assigned videos of a KOC (keeps existing assignees). */
  async function handleAssignUnassigned(m: KOCStaffMapping, userId: string) {
    if (m.creatorId === 'unknown' || !userId || userId === 'none') return;
    setSaving(m.creatorId);
    try {
      const { error } = await supabase
        .from('videos')
        .update({ assigned_user_id: userId })
        .eq('creator_id', m.creatorId)
        .eq('source_type', 'koc')
        .is('assigned_user_id', null);
      if (error) throw error;
      const ids = Array.from(new Set([...m.assignedUserIds, userId]));
      applyVideoChange(m.creatorId, v => (v.assignedUserId ? v : { ...v, assignedUserId: userId }), {
        assignedUserIds: ids,
        unassignedCount: 0,
        assignedUserId: ids.length === 1 ? ids[0] : null,
      });
      flash('success', `Đã gán ${m.unassignedCount} video chưa phân bổ cho ${staffName(userId)}!`);
    } catch (err: any) {
      flash('error', 'Lỗi khi lưu: ' + err.message);
    } finally {
      setSaving(null);
    }
  }

  /** Assign a single video. */
  async function handleAssignVideo(creatorId: string, videoId: string, userId: string) {
    const newId = userId === 'none' ? null : userId;
    setSaving(videoId);
    try {
      const { error } = await supabase
        .from('videos')
        .update({ assigned_user_id: newId })
        .eq('video_id', videoId);
      if (error) throw error;
      applyVideoChange(creatorId, v => (v.videoId === videoId ? { ...v, assignedUserId: newId } : v), {});
      flash('success', 'Đã cập nhật nhân viên cho video!');
    } catch (err: any) {
      flash('error', 'Lỗi khi lưu: ' + err.message);
    } finally {
      setSaving(null);
    }
  }

  const staffName = (id: string) => staff.find(s => s.id === id)?.display_name || 'Nhân viên khác';

  /** Label for the KOC-level select when its videos are split or partly assigned. */
  function mixedLabel(m: KOCStaffMapping) {
    if (m.assignedUserIds.length > 1) return `Nhiều nhân viên (${m.assignedUserIds.length})`;
    return `${staffName(m.assignedUserIds[0])} · +${m.unassignedCount} chưa gán`;
  }

  const isMixed = (m: KOCStaffMapping) =>
    m.assignedUserIds.length > 1 || (m.assignedUserIds.length === 1 && m.unassignedCount > 0);

  const formatCurrency = (val: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(val);
  const formatDate = (val: string | null) => (val ? new Date(val).toLocaleDateString('vi-VN') : '—');
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  function renderVideoPanel(m: KOCStaffMapping) {
    const list = videoLists[m.creatorId];
    if (!list || list.status === 'loading') {
      return (
        <div className="py-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin text-primary" /> Đang tải danh sách video...
        </div>
      );
    }
    if (list.status === 'error') {
      return (
        <div className="py-4 text-sm text-red-500">
          Lỗi tải video: {list.error}
          {list.error.includes('get_koc_videos_for_mapping') && ' (cần chạy migration koc_mapping_per_video.sql trên Supabase)'}
          <Button variant="outline" size="sm" className="ml-3 border-[#30363d]" onClick={() => fetchVideos(m.creatorId)}>
            Thử lại
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {m.unassignedCount > 0 && m.creatorId !== 'unknown' && (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>Gán <b className="text-amber-400">{m.unassignedCount}</b> video chưa phân bổ cho:</span>
            <Select value="" onValueChange={(val) => handleAssignUnassigned(m, val)} disabled={saving === m.creatorId}>
              <SelectTrigger className="bg-[#0d1117] border-[#30363d] h-8 w-[220px]">
                <SelectValue placeholder="Chọn nhân viên..." />
              </SelectTrigger>
              <SelectContent className="bg-[#161b22] border-[#30363d] text-white">
                {staff.map(s => (
                  <SelectItem key={s.id} value={s.id}>{s.display_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="opacity-70">(video đã gán giữ nguyên)</span>
          </div>
        )}
        <table className="w-full text-left">
          <thead>
            <tr className="text-[10px] uppercase font-bold text-muted-foreground border-b border-[#30363d]">
              <th className="px-3 py-2">Video</th>
              <th className="px-3 py-2">Ngày đăng</th>
              <th className="px-3 py-2">Sản phẩm</th>
              <th className="px-3 py-2 text-right">GMV</th>
              <th className="px-3 py-2">Nhân viên book</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#30363d]/60">
            {list.videos.map(v => (
              <tr key={v.videoId} className="hover:bg-white/[0.02]">
                <td className="px-3 py-2 max-w-[360px]">
                  <div className="text-sm text-white truncate" title={v.videoTitle || ''}>{v.videoTitle || '(Không có tiêu đề)'}</div>
                  <div className="text-[11px] font-mono text-[#94a3b8]">{v.videoId}</div>
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{formatDate(v.publishedAt)}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground max-w-[260px]">
                  <div className="truncate" title={v.productName || ''}>{v.productName || '—'}</div>
                </td>
                <td className="px-3 py-2 text-right text-sm font-semibold text-emerald-500 whitespace-nowrap">{formatCurrency(v.gmv)}</td>
                <td className="px-3 py-2 w-[260px]">
                  <div className="flex items-center gap-2">
                    <Select
                      value={v.assignedUserId || 'none'}
                      onValueChange={(val) => handleAssignVideo(m.creatorId, v.videoId, val)}
                      disabled={saving === v.videoId}
                    >
                      <SelectTrigger className={cn("bg-[#0d1117] border-[#30363d] h-8", !v.assignedUserId && "text-muted-foreground")}>
                        <SelectValue placeholder="Chọn nhân viên..." />
                      </SelectTrigger>
                      <SelectContent className="bg-[#161b22] border-[#30363d] text-white">
                        <SelectItem value="none">Chưa phân bổ</SelectItem>
                        {staff.map(s => (
                          <SelectItem key={s.id} value={s.id}>{s.display_name}</SelectItem>
                        ))}
                        {v.assignedUserId && !staff.some(s => s.id === v.assignedUserId) && (
                          <SelectItem value={v.assignedUserId} disabled>Nhân viên khác</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    {saving === v.videoId && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
                  </div>
                </td>
              </tr>
            ))}
            {list.videos.length === 0 && (
              <tr><td colSpan={5} className="py-6 text-center text-sm text-muted-foreground">Không có video.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen">
      <DashboardHeader
        title="Quản lý Booking KOC"
        subtitle="Phân bổ nhân viên booking theo từng video KOC/Affiliate"
      />

      <div className="p-6 space-y-6">
        {msg && (
          <div className={cn(
            "p-4 rounded-lg flex items-center gap-3 animate-in fade-in slide-in-from-top-2",
            msg.type === 'success' ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20" : "bg-red-500/10 text-red-500 border border-red-500/20"
          )}>
            <CheckCircle2 className="w-5 h-5" />
            <span className="text-sm font-medium">{msg.text}</span>
          </div>
        )}

        <div className="flex items-center gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Tìm kiếm KOC theo tên hoặc ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 bg-[#161b22] border-[#30363d]"
            />
          </div>
          <Button variant="outline" className="border-[#30363d]" onClick={fetchMappings}>
            Làm mới dữ liệu
          </Button>
        </div>

        <Card className="border-[#30363d] bg-[#161b22]">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Users className="w-5 h-5 text-primary" />
              Danh sách KOC & Phân bổ nhân viên ({totalCount})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center gap-4">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">Đang tải danh sách KOC...</p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#30363d] text-[10px] uppercase font-bold text-muted-foreground bg-[#0d1117]/50">
                        <th className="px-4 py-3">KOC / Affiliate</th>
                        <th className="px-4 py-3">ID Hệ thống</th>
                        <th className="px-4 py-3 text-right">Tổng Clip</th>
                        <th className="px-4 py-3 text-right">Tổng GMV</th>
                        <th className="px-4 py-3">Nhân viên phụ trách</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#30363d]">
                      {mappings.map((m) => (
                        <React.Fragment key={m.creatorId}>
                        <tr className="group hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-4">
                            <button
                              type="button"
                              onClick={() => toggleExpand(m.creatorId)}
                              className="flex items-center gap-2 text-left"
                              title="Xem & gán nhân viên cho từng video"
                            >
                              <ChevronDown className={cn(
                                "w-4 h-4 text-muted-foreground transition-transform shrink-0",
                                !expanded.has(m.creatorId) && "-rotate-90"
                              )} />
                              <span className="font-bold text-white">{m.creatorName}</span>
                            </button>
                          </td>
                          <td className="px-4 py-4 text-xs font-mono text-[#94a3b8]">
                            {m.creatorId}
                          </td>
                          <td className="px-4 py-4 text-right">
                            <Badge variant="outline" className="border-[#30363d]">{m.videoCount}</Badge>
                          </td>
                          <td className="px-4 py-4 text-right font-bold text-emerald-500">
                            {formatCurrency(m.totalGMV)}
                          </td>
                          <td className="px-4 py-4 w-[320px]">
                            <div className="flex items-center gap-2">
                              <Select
                                value={isMixed(m) ? MIXED_VALUE : (m.assignedUserId || 'none')}
                                onValueChange={(val) => handleAssignAll(m, val)}
                                disabled={saving === m.creatorId || m.creatorId === 'unknown'}
                              >
                                <SelectTrigger
                                  className={cn("bg-[#0d1117] border-[#30363d] h-9", isMixed(m) && "text-amber-400")}
                                  title={isMixed(m) ? `${mixedLabel(m)} — chọn để gán tất cả video` : "Gán tất cả video của KOC"}
                                >
                                  <SelectValue placeholder="Chọn nhân viên..." />
                                </SelectTrigger>
                                <SelectContent className="bg-[#161b22] border-[#30363d] text-white">
                                  {isMixed(m) && (
                                    <SelectItem value={MIXED_VALUE} disabled>{mixedLabel(m)}</SelectItem>
                                  )}
                                  <SelectItem value="none">Chưa phân bổ</SelectItem>
                                  {staff.map(s => (
                                    <SelectItem key={s.id} value={s.id}>{s.display_name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {saving === m.creatorId && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
                            </div>
                          </td>
                        </tr>
                        {expanded.has(m.creatorId) && (
                          <tr className="bg-[#0d1117]/60">
                            <td colSpan={5} className="px-4 py-3">
                              {renderVideoPanel(m)}
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                      ))}
                      {mappings.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-20 text-center text-muted-foreground">
                            {debouncedSearch
                              ? `Không tìm thấy KOC nào khớp với "${debouncedSearch}".`
                              : 'Không tìm thấy dữ liệu KOC. Vui lòng upload file từ TikTok Shop.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {totalCount > 0 && (
                  <div className="flex flex-col sm:flex-row justify-between items-center gap-4 pt-4 px-2 border-t border-[#30363d]">
                    <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
                      {(page - 1) * pageSize + 1} - {Math.min(page * pageSize, totalCount)} của {totalCount} KOC
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={pageSize}
                        onChange={(e) => setPageSize(Number(e.target.value))}
                        className="bg-[#161b22] border border-[#30363d] text-xs font-bold py-1.5 px-3 rounded-lg focus:outline-none appearance-none pr-8 cursor-pointer hover:border-primary/50 transition-colors"
                      >
                        <option value={10}>10/Trang</option>
                        <option value={20}>20/Trang</option>
                        <option value={50}>50/Trang</option>
                        <option value={100}>100/Trang</option>
                      </select>

                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="icon" className="h-8 w-8 border-[#30363d] bg-transparent hover:bg-primary/10 disabled:opacity-30"
                          onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                          <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <span className="text-xs font-bold text-foreground px-2">
                          Trang {page} / {totalPages}
                        </span>
                        <Button variant="outline" size="icon" className="h-8 w-8 border-[#30363d] bg-transparent hover:bg-primary/10 disabled:opacity-30"
                          onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
