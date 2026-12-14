'use client';

import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import type { PostgrestError } from '@supabase/supabase-js';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScorecardValue } from '@/components/ScorecardValue';
import { Button } from '@/components/ui/button';
import { TrendingUp, TrendingDown, UserCheck, FileDown, Loader2, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { VideoWithMetrics, Profile } from '@/types';
import { VideoTable } from '@/components/VideoTable';
import { useUser } from '@/components/user-context';
import DashboardHeader from '@/components/DashboardHeader';
import { DateRangePicker } from '@/components/date-range-picker';
import { DateRange } from 'react-day-picker';
import { subDays, startOfToday, format } from 'date-fns';
import { toPng } from 'html-to-image';
import FilterBar, { FilterState } from '@/components/FilterBar';
import { Leaderboard, LeaderboardEntry } from '@/components/Leaderboard';
import { TimeSeriesChart } from '@/components/TimeSeriesChart';
import { fetchVideosWithMetrics, fetchVideosSummary, fetchVideosTimeSeries, VideosSummary, TimeSeriesMetricPoint } from '@/lib/queries';

const INITIAL_FILTERS: FilterState = {
  search: '',
  productId: '',
  tagIds: [],
  minGMV: '',
  minViews: '',
  sourceType: 'koc',
  staffId: '',
};

const EMPTY_SUMMARY: VideosSummary = {
  totalGMV: 0,
  totalViews: 0,
  totalOrders: 0,
  totalVideos: 0,
  totalCreators: 0,
  totalGMVDirect: 0,
  totalGMVIndirect: 0,
  totalClicks: 0,
  totalImpressions: 0,
};

type TagLbRow = { group_name: string; tag_id: string; tag_name: string; total_gmv: number | string; video_count: number | string; rank_in_group: number };
type TagLbEntry = { id: string; name: string; gmv: number; videoCount: number };

const TAG_GROUP_TABS: ReadonlyArray<{ key: 'Format' | 'Hook' | 'Sound'; label: string; groupName: string }> = [
  { key: 'Format', label: 'Format', groupName: 'Content Format' },
  { key: 'Hook',   label: 'Hook',   groupName: 'Hook Style'    },
  { key: 'Sound',  label: 'Sound',  groupName: 'Sound'         },
];

export default function BookingTeamPage() {
  const { user } = useUser();
  const [summary, setSummary] = useState<VideosSummary>(EMPTY_SUMMARY);
  const [timeSeries, setTimeSeries] = useState<TimeSeriesMetricPoint[]>([]);
  const [kocLeaderboard, setKocLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [staffLeaderboard, setStaffLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [tagLeaderboard, setTagLeaderboard] = useState<Record<string, TagLbEntry[]>>({});
  const [activeTagTab, setActiveTagTab] = useState<'Format' | 'Hook' | 'Sound'>('Format');
  const [paginatedVideos, setPaginatedVideos] = useState<VideoWithMetrics[]>([]);
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [date, setDate] = useState<DateRange | undefined>({
    from: subDays(startOfToday(), 365),
    to: startOfToday(),
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalCount, setTotalCount] = useState(0);

  const dashboardRef = useRef<HTMLDivElement>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const periodStart = date?.from ? format(date.from, 'yyyy-MM-dd') : undefined;
      const periodEnd = date?.to ? format(date.to, 'yyyy-MM-dd') : undefined;

      const baseParams = {
        periodStart,
        periodEnd,
        sourceType: 'koc',
        productId: filters.productId,
        minGMV: filters.minGMV,
        minViews: filters.minViews,
        search: filters.search,
        tagIds: filters.tagIds,
        assignedUserId: filters.staffId,
      };

      const rpcArgs = {
        p_period_start: periodStart ?? null,
        p_period_end: periodEnd ?? null,
        p_source_type: 'koc',
        p_product_id: filters.productId || null,
        p_min_gmv: filters.minGMV ? parseInt(filters.minGMV) : null,
        p_min_views: filters.minViews ? parseInt(filters.minViews) : null,
        p_search: filters.search || null,
        p_tag_ids: filters.tagIds && filters.tagIds.length > 0 ? filters.tagIds : null,
        p_assigned_user_id: filters.staffId || null,
        p_limit: 5,
      };

      const { p_limit: _ignore, ...tagBaseArgs } = rpcArgs;
      const tagRpcArgs = {
        ...tagBaseArgs,
        p_groups: TAG_GROUP_TABS.map(t => t.groupName),
        p_limit_per_group: 5,
      };

      const [summaryResult, timeSeriesResult, tableResult, usersResult, staffLbResult, kocLbResult, tagLbResult] = await Promise.all([
        fetchVideosSummary(baseParams),
        fetchVideosTimeSeries(baseParams),
        fetchVideosWithMetrics({
          ...baseParams,
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
        supabase.from('profiles').select('*').eq('is_active', true),
        // Booking team is small — rank every staff member, not just the top 5.
        supabase.rpc('get_top_booking_staff_leaderboard', { ...rpcArgs, p_limit: 100 }),
        supabase.rpc('get_top_kocs_leaderboard', rpcArgs),
        supabase.rpc('get_top_tags_by_group_leaderboard', tagRpcArgs),
      ]);

      setSummary(summaryResult);
      setTimeSeries(timeSeriesResult);
      setPaginatedVideos(tableResult.data);
      setTotalCount(tableResult.totalCount);

      if (usersResult.error) throw usersResult.error;
      const activeUsers = (usersResult.data as Profile[]) || [];
      setUsers(activeUsers);

      if (staffLbResult.error) throw staffLbResult.error as PostgrestError;
      // Only staff who still have an active booking account are ranked;
      // videos left on deleted/deactivated accounts (staff who left) are hidden.
      const activeStaffIds = new Set(
        activeUsers
          .filter(u => u.role === 'staff_booking' || u.role === 'leader_booking')
          .map(u => u.id)
      );
      const ranked: LeaderboardEntry[] = ((staffLbResult.data ?? []) as Array<{
        assigned_user_id: string;
        display_name: string | null;
        total_gmv: number | string;
        koc_count: number | string;
      }>).filter(r => activeStaffIds.has(r.assigned_user_id)).map(r => ({
        id: r.assigned_user_id,
        name: r.display_name || 'Nhân viên',
        value: Number(r.total_gmv) || 0,
        subtitle: `Phụ trách ${Number(r.koc_count) || 0} KOCs`,
      }));
      // Active booking staff with no assigned videos still appear, at 0 GMV.
      const rankedIds = new Set(ranked.map(e => e.id));
      const zeroEntries: LeaderboardEntry[] = activeUsers
        .filter(u => activeStaffIds.has(u.id) && !rankedIds.has(u.id))
        .filter(u => !filters.staffId || u.id === filters.staffId)
        .sort((a, b) => (a.display_name || '').localeCompare(b.display_name || '', 'vi'))
        .map(u => ({
          id: u.id,
          name: u.display_name || 'Nhân viên',
          value: 0,
          subtitle: 'Phụ trách 0 KOCs',
        }));
      setStaffLeaderboard([...ranked, ...zeroEntries]);

      if (kocLbResult.error) throw kocLbResult.error as PostgrestError;
      setKocLeaderboard(
        ((kocLbResult.data ?? []) as Array<{
          creator_id: string;
          creator_name: string | null;
          total_gmv: number | string;
          video_count: number | string;
        }>).map(r => ({
          id: r.creator_id,
          name: r.creator_name || 'Hợp tác viên',
          value: Number(r.total_gmv) || 0,
          subtitle: `${Number(r.video_count) || 0} videos clip`,
        }))
      );

      if (tagLbResult.error) throw tagLbResult.error as PostgrestError;
      const grouped: Record<string, TagLbEntry[]> = {};
      for (const row of (tagLbResult.data ?? []) as TagLbRow[]) {
        const list = grouped[row.group_name] ?? (grouped[row.group_name] = []);
        list.push({
          id: row.tag_id,
          name: row.tag_name,
          gmv: Number(row.total_gmv) || 0,
          videoCount: Number(row.video_count) || 0,
        });
      }
      setTagLeaderboard(grouped);
    } catch (error) {
      console.error('Lỗi khi tải dữ liệu KOC:', error);
    } finally {
      setLoading(false);
    }
  }, [date, filters, page, pageSize]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const bookingStaff = useMemo(
    () => users.filter(u => u.role === 'staff_booking' || u.role === 'leader_booking'),
    [users]
  );

  const formatCurrency = (val: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(val);
  const formatNumber = (val: number) => new Intl.NumberFormat('vi-VN').format(val);

  const scorecards = [
    { label: 'GMV Tổng', value: formatCurrency(summary.totalGMV), change: '', up: true },
    { label: 'GMV trực tiếp', value: formatCurrency(summary.totalGMVDirect), change: '', up: true },
    { label: 'Đơn hàng KOC', value: formatNumber(summary.totalOrders), change: '', up: true },
    { label: 'Số KOC đã lên clip', value: formatNumber(summary.totalCreators), change: '', up: true },
    { label: 'Tổng lượt xem KOC', value: formatNumber(summary.totalViews), change: '', up: true },
  ];

  const handleExport = async () => {
    if (dashboardRef.current === null) return;
    try {
      const dataUrl = await toPng(dashboardRef.current, {
        cacheBust: true,
        backgroundColor: '#0d1117',
        pixelRatio: 2,
        filter: (node: HTMLElement) => {
          const exclusionClasses = ['DateRangePicker', 'Button', 'export-ignore', 'FilterBar'];
          return !exclusionClasses.some(cls => node.classList?.contains(cls));
        }
      });
      const link = document.createElement('a');
      link.download = `koc-report-${new Date().getTime()}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error('Lỗi khi xuất báo cáo:', err);
    }
  };

  return (
    <div className="flex flex-col min-h-screen">
      <DashboardHeader
        title="KOC / Affiliate Performance"
        subtitle="Hiệu quả chiến dịch Influencer Marketing"
      >
        <div className="flex items-center gap-3">
          <DateRangePicker date={date} setDate={setDate} />
          <Button size="sm" variant="outline" onClick={handleExport} className="export-ignore border-[#30363d] text-[#94a3b8] hover:text-white">
            <FileDown className="mr-2 h-4 w-4" />
            Lưu báo cáo
          </Button>
        </div>
      </DashboardHeader>

      <div className="p-6 space-y-8" ref={dashboardRef}>
        <div className="export-ignore">
          <FilterBar
            filters={filters}
            setFilters={setFilters}
            onClear={() => setFilters(INITIAL_FILTERS)}
            showStaffFilter
            staffOptions={bookingStaff}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 animate-in fade-in slide-in-from-bottom-4 duration-700">
          {scorecards.map((item) => (
            <Card key={item.label} className="border-[#30363d] bg-[#161b22] hover:border-purple-500/50 transition-all">
              <CardContent className="p-4 sm:p-6">
                <p className="text-xs font-bold uppercase tracking-wider text-[#94a3b8]">{item.label}</p>
                <ScorecardValue value={item.value} numberClassName="text-xl sm:text-2xl lg:text-3xl" />
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Time-series trend chart */}
        <div className="animate-in fade-in slide-in-from-bottom-6 duration-1000">
          <TimeSeriesChart
            data={timeSeries}
            loading={loading}
            accent="purple"
            title="Xu hướng GMV / Đơn hàng / Lượt xem kênh KOC"
          />
        </div>

        {/* Leaderboards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Leaderboard title="TOP KOC / Affiliate" entityType="koc" entries={kocLeaderboard} valueLabel={formatCurrency} />
          <Leaderboard title="TOP Nhân viên Booking" entityType="staff" entries={staffLeaderboard} valueLabel={formatCurrency} />
          <Card className="border-[#30363d] bg-[#161b22] overflow-hidden flex flex-col">
            <CardHeader className="pb-2 flex flex-row items-center justify-between border-b border-[#30363d] bg-[#0d1117]/50">
              <CardTitle className="text-sm font-black uppercase tracking-widest text-[#94a3b8] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-500" />
                Xếp hạng Hiệu quả Content
              </CardTitle>
              <div className="flex items-center gap-1 export-ignore">
                {TAG_GROUP_TABS.map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTagTab(tab.key)}
                    className={cn(
                      "px-3 py-1 text-xs font-bold uppercase tracking-wider rounded-md transition-colors",
                      activeTagTab === tab.key
                        ? "bg-purple-500/15 text-purple-400 border border-purple-500/30"
                        : "text-muted-foreground hover:text-white hover:bg-white/[0.04] border border-transparent"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="p-4 flex-1">
              {(() => {
                const groupName = TAG_GROUP_TABS.find(t => t.key === activeTagTab)?.groupName ?? '';
                const entries = tagLeaderboard[groupName] ?? [];
                const max = entries.length > 0 ? entries[0].gmv : 0;
                if (entries.length === 0) {
                  return (
                    <div className="py-10 text-center text-sm text-muted-foreground">
                      Chưa có dữ liệu cho nhóm &quot;{groupName}&quot;.
                    </div>
                  );
                }
                return (
                  <ol className="space-y-3">
                    {entries.map((e, idx) => {
                      const pct = max > 0 ? Math.max(2, Math.round((e.gmv / max) * 100)) : 0;
                      return (
                        <li key={e.id} className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-bold text-muted-foreground w-5 shrink-0">#{idx + 1}</span>
                              <span className="font-bold text-white truncate">{e.name}</span>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-sm font-bold text-purple-400">{formatCurrency(e.gmv)}</div>
                              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{e.videoCount} video clip</div>
                            </div>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#0d1117] overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-purple-500/70 to-purple-400"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                );
              })()}
            </CardContent>
          </Card>
        </div>

        {/* Video Table */}
        <div className="space-y-4 animate-in fade-in slide-in-from-bottom-8 duration-1000">
          <h2 className="text-xl font-black flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-purple-500" />
            Chi tiết video từ KOC ({totalCount})
          </h2>

          {loading ? (
            <div className="h-48 flex items-center justify-center border border-[#30363d] rounded-2xl bg-[#161b22]">
              <Loader2 className="animate-spin h-8 w-8 text-primary" />
            </div>
          ) : paginatedVideos.length === 0 ? (
            <Card className="border-[#30363d] bg-[#161b22] border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-10 text-center">
                <p className="text-muted-foreground">Không tìm thấy video KOC nào.</p>
                <Button variant="outline" className="mt-6 border-[#30363d]" onClick={() => setFilters(INITIAL_FILTERS)}>
                  Xóa tất cả bộ lọc
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              <VideoTable videos={paginatedVideos} users={users} onRefresh={fetchData} />

              <div className="flex flex-col sm:flex-row justify-between items-center gap-4 py-4 px-2 border-t border-[#30363d] export-ignore">
                <div className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
                  {(page - 1) * pageSize + 1} - {Math.min(page * pageSize, totalCount)} của {totalCount} video
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                    className="bg-[#161b22] border border-[#30363d] text-xs font-bold py-1.5 px-3 rounded-lg focus:outline-none appearance-none pr-8 cursor-pointer hover:border-primary/50 transition-colors"
                  >
                    <option value={10}>10/Trang</option>
                    <option value={20}>20/Trang</option>
                    <option value={50}>50/Trang</option>
                  </select>

                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-8 w-8 border-[#30363d] bg-transparent hover:bg-primary/10 disabled:opacity-30"
                      onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-xs font-bold text-foreground px-2">
                      Trang {page} / {Math.max(1, Math.ceil(totalCount / pageSize))}
                    </span>
                    <Button variant="outline" size="icon" className="h-8 w-8 border-[#30363d] bg-transparent hover:bg-primary/10 disabled:opacity-30"
                      onClick={() => setPage(p => p + 1)} disabled={page >= Math.ceil(totalCount / pageSize)}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
