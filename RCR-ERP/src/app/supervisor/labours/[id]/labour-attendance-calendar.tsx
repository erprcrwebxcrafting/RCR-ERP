"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  IndianRupee,
  CalendarDays,
  Sparkles,
  Lock,
  Layers,
  Check,
  Loader2,
  X,
} from "lucide-react";
import type { BulkAttendanceEntry } from "./attendance-service";
import { toast } from "sonner";

type AttendanceRecord = {
  id: string;
  labourId: string;
  date: string | Date;
  status: "PRESENT" | "HALF_DAY" | "ABSENT" | string;
  hajari: number;
  hajariRate: number;
  createdAt: string | Date;
};

type Props = {
  labour: {
    id: string;
    name: string;
    dailyWage: number;
    isForeman?: boolean;
    active?: boolean;
    joiningDate?: string | Date | null;
    statusHistory?: any[];
  };
  initialAttendances: AttendanceRecord[];
};

function getUtcDateKey(dInput: string | Date): string | null {
  const d = new Date(dInput);
  if (isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function LabourAttendanceCalendar({ labour, initialAttendances }: Props) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [attendances, setAttendances] = useState<AttendanceRecord[]>(initialAttendances || []);
  const [savingDates, setSavingDates] = useState<Record<string, number>>({});
  const requestSeqRef = useRef<Record<string, number>>({});
  const [mounted, setMounted] = useState(false);

  // Bulk Attendance State
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedDays, setSelectedDays] = useState<Set<number>>(new Set());
  const [bulkHajari, setBulkHajari] = useState<string>("1");
  const [customBulkHajari, setCustomBulkHajari] = useState<string>("");
  const [skipSundays, setSkipSundays] = useState(false);
  const [onlyUnmarked, setOnlyUnmarked] = useState(true);
  const [rangeFrom, setRangeFrom] = useState<number>(1);
  const [rangeTo, setRangeTo] = useState<number>(31);
  const [isBulkSaving, setIsBulkSaving] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setAttendances(initialAttendances || []);
  }, [initialAttendances]);

  const activeSavesCount = useMemo(
    () => Object.values(savingDates).reduce((sum, count) => sum + count, 0),
    [savingDates]
  );

  useEffect(() => {
    if (activeSavesCount === 0 && !isBulkSaving) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [activeSavesCount, isBulkSaving]);

  const standardDailyRate =
    typeof labour?.dailyWage === "string"
      ? parseFloat(labour.dailyWage) || 0
      : labour?.dailyWage || 0;

  // Pre-normalize & sort status history once instead of 30x per render
  const normalizedHistory = useMemo(() => {
    return (labour?.statusHistory || [])
      .map((h: any) => {
        let t = 0;
        if (h?.effectiveDate) {
          const hd = new Date(h.effectiveDate);
          if (!isNaN(hd.getTime())) {
            t = new Date(hd.getFullYear(), hd.getMonth(), hd.getDate(), 0, 0, 0, 0).getTime();
          }
        }
        return {
          status: h?.status,
          time: t,
          createdAt: h?.createdAt ? new Date(h.createdAt).getTime() : 0,
          reason: h?.reason,
        };
      })
      .sort((a: any, b: any) => {
        if (b.time !== a.time) return b.time - a.time;
        return b.createdAt - a.createdAt;
      });
  }, [labour?.statusHistory]);

  const joiningMidnight = useMemo(() => {
    if (!labour?.joiningDate) return null;
    const jd = new Date(labour.joiningDate);
    if (isNaN(jd.getTime())) return null;
    return new Date(jd.getFullYear(), jd.getMonth(), jd.getDate(), 0, 0, 0, 0).getTime();
  }, [labour?.joiningDate]);

  const attendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    (attendances || []).forEach((att) => {
      if (!att || !att.date) return;
      const key = getUtcDateKey(att.date);
      if (key) map.set(key, att);
    });
    return map;
  }, [attendances]);

  const isInactiveOnDate = useCallback(
    (dateStr: string) => {
      const [y, m, dayNum] = dateStr.split("-").map(Number);
      const targetTime = new Date(y, m - 1, dayNum, 0, 0, 0, 0).getTime();
      const lastStatus = normalizedHistory.find((h: any) => h.time <= targetTime);
      if (lastStatus && lastStatus.status === "INACTIVE") {
        return { inactive: true, reason: lastStatus.reason };
      }
      if (!lastStatus && labour?.active === false) {
        return { inactive: true, reason: null };
      }
      return { inactive: false, reason: null };
    },
    [normalizedHistory, labour?.active]
  );

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const firstDayIndex = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const isDayLocked = useCallback((att?: AttendanceRecord) => {
    if (!att || !att.createdAt) return false;
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const attCreated = new Date(att.createdAt);
    return !isNaN(attCreated.getTime()) && attCreated.getTime() < thirtyDaysAgo;
  }, []);

  const isDayEligible = useCallback(
    (
      day: number,
      options?: { respectOnlyUnmarked?: boolean; respectSkipSundays?: boolean; modeVal?: string }
    ) => {
      const dateObj = new Date(year, month, day);
      const now = new Date();
      const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      if (dateObj.getTime() > todayMidnight) return false;
      if (joiningMidnight !== null && dateObj.getTime() < joiningMidnight) return false;

      const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (isInactiveOnDate(dateStr).inactive) return false;

      const att = attendanceMap.get(dateStr);
      if (isDayLocked(att)) return false;

      const activeMode = options?.modeVal ?? bulkHajari;
      if (options?.respectSkipSundays && dateObj.getDay() === 0) return false;
      if (options?.respectOnlyUnmarked && activeMode !== "clear" && att) return false;
      if (activeMode === "clear" && !att) return false;

      return true;
    },
    [year, month, joiningMidnight, isInactiveOnDate, attendanceMap, isDayLocked, bulkHajari]
  );

  const selectRange = useCallback(
    (fromDay: number, toDay: number, skipSun: boolean, onlyUnmk: boolean, modeVal?: string) => {
      const start = Math.max(1, Math.min(fromDay, toDay));
      const end = Math.min(daysInMonth, Math.max(fromDay, toDay));
      const next = new Set<number>();
      for (let d = start; d <= end; d++) {
        if (isDayEligible(d, { respectSkipSundays: skipSun, respectOnlyUnmarked: onlyUnmk, modeVal })) {
          next.add(d);
        }
      }
      setSelectedDays(next);
    },
    [daysInMonth, isDayEligible]
  );

  // Reset range bounds when month changes
  useEffect(() => {
    setRangeFrom(1);
    setRangeTo(daysInMonth);
    if (bulkMode) {
      selectRange(1, daysInMonth, skipSundays, onlyUnmarked);
    } else {
      setSelectedDays(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month, daysInMonth]);

  if (!mounted) {
    return <div className="animate-pulse space-y-6 min-h-[500px] bg-slate-50 dark:bg-slate-800 rounded-xl" />;
  }

  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
  const goToToday = () => setCurrentDate(new Date());

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  let monthHajariCount = 0;
  let monthAbsentCount = 0;
  let monthTotalEarned = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const att = attendanceMap.get(key);
    if (att) {
      const hajariVal = typeof att.hajari === "number" ? att.hajari : parseFloat(att.hajari as any) || 0;
      const rateVal =
        typeof att.hajariRate === "number"
          ? att.hajariRate
          : parseFloat(att.hajariRate as any) || standardDailyRate;
      if (hajariVal > 0) monthHajariCount += hajariVal;
      else monthAbsentCount++;
      monthTotalEarned += hajariVal * rateVal || 0;
    }
  }

  const getEstimatedRate = () => {
    if (labour?.isForeman) {
      return daysInMonth ? Math.round(((standardDailyRate * 30) / daysInMonth) * 100) / 100 : 0;
    }
    return standardDailyRate;
  };

  const adjustSavingDate = (dateStr: string, delta: number) => {
    setSavingDates((prev) => {
      const nextCount = (prev[dateStr] || 0) + delta;
      if (nextCount <= 0) {
        const { [dateStr]: _, ...rest } = prev;
        return rest;
      }
      return { ...prev, [dateStr]: nextCount };
    });
  };

  // Instant optimistic single-day update via parallel REST API (no Next.js Server Action queue or RSC re-render)
  const handleMarkHajari = async (day: number, val: string | number) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const existingAtt = attendanceMap.get(dateStr);
    const seq = (requestSeqRef.current[dateStr] || 0) + 1;
    requestSeqRef.current[dateStr] = seq;

    if (val === "clear") {
      adjustSavingDate(dateStr, 1);
      setAttendances((prev) => prev.filter((a) => getUtcDateKey(a.date) !== dateStr));

      try {
        const response = await fetch(`/api/supervisor/labours/${labour.id}/attendance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "clear", dateStr }),
        });
        const res = await response.json();
        if (!response.ok || res?.error) {
          if (requestSeqRef.current[dateStr] === seq && existingAtt) {
            setAttendances((prev) => [...prev, existingAtt]);
          }
          toast.error(res?.error || "Failed to clear attendance");
          return;
        }
        toast.success(`Cleared attendance for ${day} ${monthNames[month]}`);
      } catch (err: any) {
        if (requestSeqRef.current[dateStr] === seq && existingAtt) {
          setAttendances((prev) => [...prev, existingAtt]);
        }
        toast.error(err?.message || "Failed to clear attendance");
      } finally {
        adjustSavingDate(dateStr, -1);
      }
      return;
    }

    let hajari = typeof val === "string" ? parseFloat(val) : val;

    if (val === "custom") {
      const input = window.prompt("Enter custom Hajari value (e.g., 1.25):");
      if (!input || input.trim() === "") return;

      const parsed = parseFloat(input);
      if (isNaN(parsed) || parsed < 0) {
        toast.error("Invalid custom value entered.");
        return;
      }
      hajari = parsed;
    }

    if (isNaN(hajari) || hajari < 0) {
      toast.error("Invalid hajari value.");
      return;
    }

    const optimisticRate = existingAtt
      ? typeof existingAtt.hajariRate === "number"
        ? existingAtt.hajariRate
        : parseFloat(existingAtt.hajariRate as any) || getEstimatedRate()
      : getEstimatedRate();

    const optimisticRecord: AttendanceRecord = {
      id: existingAtt?.id || `temp-${dateStr}`,
      labourId: labour.id,
      date: `${dateStr}T00:00:00.000Z`,
      status: hajari > 0 ? "PRESENT" : "ABSENT",
      hajari,
      hajariRate: optimisticRate,
      createdAt: new Date().toISOString(),
    };

    adjustSavingDate(dateStr, 1);
    setAttendances((prev) => {
      const filtered = prev.filter((a) => getUtcDateKey(a.date) !== dateStr);
      return [...filtered, optimisticRecord];
    });

    try {
      const response = await fetch(`/api/supervisor/labours/${labour.id}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark", dateStr, hajari }),
      });
      const res = await response.json();
      if (!response.ok || res?.error) {
        if (requestSeqRef.current[dateStr] === seq) {
          setAttendances((prev) => {
            const filtered = prev.filter((a) => getUtcDateKey(a.date) !== dateStr);
            return existingAtt ? [...filtered, existingAtt] : filtered;
          });
        }
        toast.error(res?.error || "Failed to mark attendance");
        return;
      }
      if (requestSeqRef.current[dateStr] === seq && res?.record) {
        setAttendances((prev) => {
          const filtered = prev.filter((a) => getUtcDateKey(a.date) !== dateStr);
          return [...filtered, res.record];
        });
      }
      toast.success(`Marked ${hajari} Hajari for ${day} ${monthNames[month]}`);
    } catch (err: any) {
      if (requestSeqRef.current[dateStr] === seq) {
        setAttendances((prev) => {
          const filtered = prev.filter((a) => getUtcDateKey(a.date) !== dateStr);
          return existingAtt ? [...filtered, existingAtt] : filtered;
        });
      }
      toast.error(err?.message || "Failed to mark attendance");
    } finally {
      adjustSavingDate(dateStr, -1);
    }
  };

  const toggleBulkMode = () => {
    const nextMode = !bulkMode;
    setBulkMode(nextMode);
    if (nextMode) {
      setRangeFrom(1);
      setRangeTo(daysInMonth);
      selectRange(1, daysInMonth, skipSundays, onlyUnmarked);
    } else {
      setSelectedDays(new Set());
    }
  };

  const toggleDaySelected = (day: number) => {
    if (!bulkMode) return;
    if (!isDayEligible(day, { respectOnlyUnmarked: false, respectSkipSundays: false })) return;
    setSelectedDays((prev) => {
      const next = new Set(prev);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });
  };

  const handleBulkApply = async () => {
    if (selectedDays.size === 0) {
      toast.error("Please select at least one eligible day.");
      return;
    }

    let targetHajari: number | "clear";
    if (bulkHajari === "clear") {
      targetHajari = "clear";
    } else if (bulkHajari === "custom") {
      const parsed = parseFloat(customBulkHajari);
      if (isNaN(parsed) || parsed < 0) {
        toast.error("Please enter a valid custom hajari value.");
        return;
      }
      targetHajari = parsed;
    } else {
      const parsed = parseFloat(bulkHajari);
      if (isNaN(parsed) || parsed < 0) {
        toast.error("Invalid hajari value.");
        return;
      }
      targetHajari = parsed;
    }

    const sortedDays = Array.from(selectedDays).sort((a, b) => a - b);
    const entries: BulkAttendanceEntry[] = sortedDays.map((day) => ({
      dateStr: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      hajari: targetHajari,
    }));

    setIsBulkSaving(true);
    try {
      const response = await fetch(`/api/supervisor/labours/${labour.id}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk", entries }),
      });
      const res = await response.json();
      if (!response.ok || res?.error) {
        toast.error(res?.error || "Failed to save bulk attendance");
        return;
      }

      const updatedDateKeys = new Set<string>([
        ...(res.records || []).map((r: AttendanceRecord) => getUtcDateKey(r.date)).filter((k: string | null): k is string => Boolean(k)),
        ...(res.deletedDates || []),
      ]);

      setAttendances((prev) => {
        const remaining = prev.filter((a) => {
          const k = getUtcDateKey(a.date);
          return !k || !updatedDateKeys.has(k);
        });
        return [...remaining, ...res.records];
      });

      if (res.appliedCount > 0) {
        const skippedNote = res.skipped.length > 0 ? ` (${res.skipped.length} skipped)` : "";
        toast.success(
          targetHajari === "clear"
            ? `Cleared ${res.appliedCount} days in one batch!${skippedNote}`
            : `Marked ${targetHajari} Hajari for ${res.appliedCount} days!${skippedNote}`
        );
      } else {
        toast.info("No days were updated (selected days were ineligible or already unchanged).");
      }

      setBulkMode(false);
      setSelectedDays(new Set());
    } catch (err: any) {
      toast.error(err?.message || "Failed to save bulk attendance");
    } finally {
      setIsBulkSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-md">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {labour?.isForeman ? "Daily Salary Rate" : "Fixed Hajari Rate"}
                </p>
                <p className="text-xl sm:text-2xl font-black text-slate-800 dark:text-slate-100 mt-1">
                  ₹{labour?.isForeman ? (daysInMonth ? Math.round(((standardDailyRate * 30) / daysInMonth) * 100) / 100 : 0) : standardDailyRate}
                </p>
                <p className="text-[10px] sm:text-[11px] text-slate-400 font-medium mt-0.5">
                  {labour?.isForeman ? `Dynamic (₹${Math.round(standardDailyRate * 30)} ÷ ${daysInMonth} days)` : "Standard Daily Rate"}
                </p>
              </div>
              <div className="h-10 w-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600">
                <IndianRupee className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-emerald-200 dark:border-emerald-800/60 bg-gradient-to-br from-emerald-50/70 to-teal-50/70 dark:from-emerald-950/40 dark:to-teal-950/40 shadow-md">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Hajari This Month</p>
                <p className="text-xl sm:text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                  {monthHajariCount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}{" "}
                  <span className="text-sm font-semibold text-emerald-500/70">hajari</span>
                </p>
              </div>
              <div className="h-10 w-10 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-rose-200 dark:border-rose-800/60 bg-gradient-to-br from-rose-50/70 to-red-50/70 dark:from-rose-950/40 dark:to-red-950/40 shadow-md">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">Absent Days</p>
                <p className="text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">
                  {monthAbsentCount} <span className="text-sm font-semibold text-rose-500/70">days</span>
                </p>
              </div>
              <div className="h-10 w-10 rounded-xl bg-rose-500/20 flex items-center justify-center text-rose-600">
                <XCircle className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-indigo-200 dark:border-indigo-800/60 bg-gradient-to-br from-indigo-50/70 to-violet-50/70 dark:from-indigo-950/40 dark:to-violet-950/40 shadow-md">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">Earned This Month</p>
                <p className="text-xl sm:text-2xl font-black text-indigo-700 dark:text-indigo-300 mt-1">
                  ₹{monthTotalEarned.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="h-10 w-10 rounded-xl bg-indigo-500/20 flex items-center justify-center text-indigo-600">
                <Sparkles className="h-5 w-5" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden rounded-2xl">
        <CardHeader className="bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
                <CalendarDays className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  {monthNames[month]} {year}
                  {activeSavesCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 px-2 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Saving ({activeSavesCount})...
                    </span>
                  )}
                </CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  {bulkMode
                    ? "Tap days or pick a range below, then apply attendance in one batch."
                    : "Select a hajari value to mark attendance, or use Bulk Mark for the whole month."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={bulkMode ? "default" : "outline"}
                size="sm"
                onClick={toggleBulkMode}
                className={`h-9 px-3 rounded-xl font-bold gap-1.5 ${
                  bulkMode
                    ? "bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-500/20"
                    : "border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                }`}
              >
                {bulkMode ? <X className="h-4 w-4" /> : <Layers className="h-4 w-4" />}
                {bulkMode ? "Close Bulk Mode" : "Bulk Mark Month"}
              </Button>
              <Button variant="outline" size="sm" onClick={goToToday} className="h-9 px-3 rounded-xl border-slate-200 dark:border-slate-700 font-semibold">
                Today
              </Button>
              <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                <Button variant="ghost" size="icon" onClick={prevMonth} className="h-8 w-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" onClick={nextMonth} className="h-8 w-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          {/* Bulk Attendance Control Bar */}
          {bulkMode && (
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700/80 space-y-3 animate-in fade-in slide-in-from-top-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setRangeFrom(1);
                    setRangeTo(daysInMonth);
                    selectRange(1, daysInMonth, skipSundays, onlyUnmarked);
                  }}
                  className="h-8 text-xs font-bold rounded-lg"
                >
                  Select Full Month
                </Button>
                <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1">
                  <span className="text-[11px] font-semibold text-slate-500">Day</span>
                  <input
                    type="number"
                    min={1}
                    max={daysInMonth}
                    value={rangeFrom}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(daysInMonth, Number(e.target.value) || 1));
                      setRangeFrom(val);
                      selectRange(val, rangeTo, skipSundays, onlyUnmarked);
                    }}
                    className="w-11 text-xs font-bold text-center bg-transparent focus:outline-none text-slate-800 dark:text-slate-100"
                  />
                  <span className="text-[11px] font-semibold text-slate-500">to</span>
                  <input
                    type="number"
                    min={1}
                    max={daysInMonth}
                    value={rangeTo}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(daysInMonth, Number(e.target.value) || daysInMonth));
                      setRangeTo(val);
                      selectRange(rangeFrom, val, skipSundays, onlyUnmarked);
                    }}
                    className="w-11 text-xs font-bold text-center bg-transparent focus:outline-none text-slate-800 dark:text-slate-100"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedDays(new Set())}
                  className="h-8 text-xs font-semibold text-slate-500 hover:text-rose-600 rounded-lg"
                >
                  Clear Selection
                </Button>

                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer ml-1">
                  <input
                    type="checkbox"
                    checked={skipSundays}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setSkipSundays(checked);
                      selectRange(rangeFrom, rangeTo, checked, onlyUnmarked);
                    }}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Skip Sundays
                </label>

                {bulkHajari !== "clear" && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer ml-1">
                    <input
                      type="checkbox"
                      checked={onlyUnmarked}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setOnlyUnmarked(checked);
                        selectRange(rangeFrom, rangeTo, skipSundays, checked);
                      }}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Only Unmarked
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={bulkHajari}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setBulkHajari(nextVal);
                    if (nextVal === "clear" || bulkHajari === "clear") {
                      selectRange(rangeFrom, rangeTo, skipSundays, onlyUnmarked, nextVal);
                    }
                  }}
                  className="h-9 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="1">1.0 Hajari (Full Day)</option>
                  <option value="0.5">0.5 Hajari (Half Day)</option>
                  <option value="0">Absent (0 Hajari)</option>
                  {!labour?.isForeman && (
                    <>
                      <option value="1.5">1.5 Hajari</option>
                      <option value="2">2.0 Hajari (Double Shift)</option>
                      <option value="2.5">2.5 Hajari</option>
                      <option value="3">3.0 Hajari</option>
                      <option value="custom">+ Custom Hajari Value...</option>
                    </>
                  )}
                  <option value="clear">✖ Clear Selected Records</option>
                </select>

                {bulkHajari === "custom" && !labour?.isForeman && (
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    placeholder="e.g. 1.25"
                    value={customBulkHajari}
                    onChange={(e) => setCustomBulkHajari(e.target.value)}
                    className="h-9 w-24 text-xs font-bold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                )}

                <Button
                  type="button"
                  size="sm"
                  disabled={isBulkSaving || selectedDays.size === 0}
                  onClick={handleBulkApply}
                  className={`h-9 px-4 rounded-xl font-bold text-xs gap-2 shadow-md ${
                    bulkHajari === "clear"
                      ? "bg-rose-600 hover:bg-rose-700 text-white"
                      : "bg-emerald-600 hover:bg-emerald-700 text-white"
                  }`}
                >
                  {isBulkSaving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving {selectedDays.size} Days...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {bulkHajari === "clear"
                        ? `Clear ${selectedDays.size} Selected Days`
                        : `Apply to ${selectedDays.size} Days`}
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-4 sm:p-6 overflow-hidden">
          <div className="overflow-x-auto pb-4 -mx-4 px-4 sm:mx-0 sm:px-0">
            <div className="min-w-[600px]">
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5 md:gap-2 mb-2 text-center">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dayName, idx) => (
                  <div
                    key={dayName}
                    className={`py-2 text-xs font-extrabold uppercase tracking-wider rounded-lg ${
                      idx === 0 || idx === 6
                        ? "text-rose-500 bg-rose-50/40 dark:bg-rose-950/20"
                        : "text-slate-600 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-800/30"
                    }`}
                  >
                    {dayName}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1 sm:gap-1.5 md:gap-2">
                {Array.from({ length: firstDayIndex }).map((_, idx) => (
                  <div
                    key={`blank-${idx}`}
                    className="min-h-[90px] sm:min-h-[110px] rounded-xl bg-slate-50/30 dark:bg-slate-800/10 border border-dashed border-slate-100 dark:border-slate-800/40 opacity-40"
                  />
                ))}

                {Array.from({ length: daysInMonth }).map((_, idx) => {
                  const day = idx + 1;
                  const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const att = attendanceMap.get(dateStr);
                  const now = new Date();
                  const isToday = now.getDate() === day && now.getMonth() === month && now.getFullYear() === year;

                  const isLocked = isDayLocked(att);
                  const dateMidnight = new Date(year, month, day).getTime();
                  const isFuture = dateMidnight > new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                  const isBeforeJoining = joiningMidnight !== null && dateMidnight < joiningMidnight;
                  const { inactive: isInactive, reason: inactiveReason } = isInactiveOnDate(dateStr);

                  const hajariNum = att ? (typeof att.hajari === "number" ? att.hajari : parseFloat(att.hajari as any) || 0) : 0;
                  const rateNum = att
                    ? typeof att.hajariRate === "number"
                      ? att.hajariRate
                      : parseFloat(att.hajariRate as any) || standardDailyRate
                    : standardDailyRate;

                  const canToggleBulk = bulkMode && !isFuture && !isInactive && !isLocked && !isBeforeJoining;
                  const isSelected = bulkMode && selectedDays.has(day);
                  const isSavingDay = (savingDates[dateStr] || 0) > 0;

                  let cardBg = "bg-white dark:bg-slate-900 hover:border-blue-400";
                  if (isInactive) cardBg = "bg-slate-100 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-60 grayscale";
                  else if (isSelected) cardBg = "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-500 ring-2 ring-indigo-500 shadow-sm";
                  else if (att && hajariNum > 0) cardBg = "bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800/70 shadow-sm";
                  else if (att && hajariNum === 0) cardBg = "bg-rose-50/60 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800/70 shadow-sm";

                  return (
                    <div
                      key={day}
                      onClick={() => canToggleBulk && toggleDaySelected(day)}
                      className={`group relative min-h-[90px] sm:min-h-[110px] p-1.5 sm:p-2 md:p-2.5 rounded-xl border transition-all flex flex-col justify-between ${cardBg} ${
                        isToday && !isSelected ? "ring-2 ring-blue-500 ring-offset-1" : ""
                      } ${isFuture ? "opacity-50" : ""} ${canToggleBulk ? "cursor-pointer select-none" : ""}`}
                    >
                      <div className="flex items-start justify-between">
                        <span
                          className={`inline-flex items-center justify-center h-6 w-6 rounded-lg text-xs font-bold ${
                            isToday ? "bg-blue-600 text-white shadow-sm" : "text-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {day}
                        </span>
                        {bulkMode && !isFuture && !isInactive && !isLocked && !isBeforeJoining ? (
                          <span
                            className={`inline-flex items-center justify-center h-5 w-5 rounded-md border text-white transition-colors ${
                              isSelected
                                ? "bg-indigo-600 border-indigo-600"
                                : "border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-slate-800"
                            }`}
                          >
                            {isSelected && <Check className="h-3.5 w-3.5" />}
                          </span>
                        ) : (
                          att &&
                          !isInactive && (
                            <div
                              className={`flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md w-fit ${
                                hajariNum > 0
                                  ? "text-emerald-700 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-900/50"
                                  : "text-rose-700 dark:text-rose-300 bg-rose-100/80 dark:bg-rose-900/50"
                              }`}
                            >
                              {isSavingDay && <Loader2 className="h-2.5 w-2.5 animate-spin shrink-0" />}
                              {hajariNum > 0 ? `${hajariNum} Hajari` : "Absent"}
                            </div>
                          )
                        )}
                      </div>

                      <div className="my-1">
                        {isInactive ? (
                          <div className="flex flex-col items-center justify-center h-full opacity-50 pt-1 sm:pt-2">
                            <XCircle className="h-5 w-5 sm:h-6 sm:w-6 text-slate-400 mb-1" />
                            <span className="text-[10px] font-bold text-slate-500">Inactive</span>
                            {inactiveReason && (
                              <span
                                className="text-[9px] font-medium text-slate-500 max-w-full text-center truncate px-1 mt-0.5"
                                title={inactiveReason}
                              >
                                {inactiveReason}
                              </span>
                            )}
                          </div>
                        ) : att ? (
                          <div className="text-left">
                            <div className="text-[11px] sm:text-xs font-black tracking-tight text-slate-800 dark:text-slate-100">
                              ₹{((hajariNum * rateNum) || 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </div>
                            <p className="text-[9px] text-slate-400 font-medium truncate">Rate: ₹{Math.round(rateNum * 100) / 100}</p>
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-300 dark:text-slate-600 italic">
                            {isBeforeJoining ? "Not joined" : "Not marked"}
                          </div>
                        )}
                      </div>

                      {!bulkMode && !isFuture && !isInactive && (
                        <div className="pt-1 border-t border-slate-100 dark:border-slate-800/60 opacity-90 sm:opacity-0 group-hover:opacity-100 transition-opacity mt-auto">
                          {isLocked ? (
                            <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-rose-500 bg-rose-50 dark:bg-rose-500/10 py-1 rounded">
                              <Lock className="h-3 w-3" /> Locked
                            </div>
                          ) : (
                            <select
                              className="w-full text-xs font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded p-1 text-slate-700 dark:text-slate-300 focus:outline-none focus:border-blue-500 cursor-pointer"
                              value={att ? String(hajariNum) : ""}
                              onChange={(e) => handleMarkHajari(day, e.target.value)}
                            >
                              <option value="" disabled>
                                Select Hajari
                              </option>
                              <option value="0">Absent (0 Hajari)</option>
                              <option value="0.5">0.5 Hajari (Half Day)</option>
                              <option value="1">1.0 Hajari (Full Day)</option>
                              {!labour?.isForeman && (
                                <>
                                  <option value="1.5">1.5 Hajari (1.5 Shifts)</option>
                                  <option value="2">2.0 Hajari (Double Shift)</option>
                                  <option value="2.5">2.5 Hajari (2.5 Shifts)</option>
                                  <option value="3">3.0 Hajari (Triple Shift)</option>
                                  <option value="3.5">3.5 Hajari</option>
                                  <option value="4">4.0 Hajari</option>
                                  <option value="4.5">4.5 Hajari</option>
                                  <option value="5">5.0 Hajari</option>
                                  <option value="5.5">5.5 Hajari</option>
                                  <option value="6">6.0 Hajari</option>
                                  <option value="6.5">6.5 Hajari</option>
                                  <option value="7">7.0 Hajari</option>
                                  <option value="7.5">7.5 Hajari</option>
                                  <option value="8">8.0 Hajari</option>
                                  <option value="8.5">8.5 Hajari</option>
                                  <option value="9">9.0 Hajari</option>
                                  <option value="9.5">9.5 Hajari</option>
                                  <option value="10">10.0 Hajari</option>
                                </>
                              )}
                              {att && (
                                <option value="clear" className="font-bold text-rose-600 bg-rose-50 dark:bg-rose-900/20">
                                  ✖ Clear Record
                                </option>
                              )}
                              {!labour?.isForeman && (
                                <option value="custom" className="font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900">
                                  + Custom Hajari Value...
                                </option>
                              )}
                            </select>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
