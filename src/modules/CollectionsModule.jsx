import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft, Plus, Search, Printer, Copy, Download,
  CheckCircle2, Archive, Trash2, Calendar, RefreshCw, ShieldCheck
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useClassAccess } from '../lib/useClassAccess';
import { exportReportPDF, exportReportJPEG } from '../lib/exportReport';
import * as XLSX from 'xlsx';

const CLASS_ORDER = ['S1', 'S2', 'S3', 'S4', 'S5', 'SS1', 'SS2', 'D1', 'D2', 'D3'];
const CATEGORIES = [
  'Coupon', 'Examination', 'Calendar', 'Study Tour',
  'Special Deposit', 'Programme', 'Class Fund', 'General', 'Other'
];
const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Other'];

function sortClassList(list) {
  return [...new Set((list || []).filter(Boolean))]
    .filter(c => c.toUpperCase() !== 'ALUMNI' && c.toUpperCase() !== 'TRANSFERRED')
    .sort((a, b) => {
      const ia = CLASS_ORDER.indexOf(a);
      const ib = CLASS_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
}

function todayISO() {
  return new Date().toLocaleDateString('en-CA');
}

function fmtRs(n) {
  const num = Number(n) || 0;
  return '₹' + num.toLocaleString('en-IN');
}

function getEffectiveStatus(drive) {
  if (!drive) return 'active';
  if (drive.status === 'active' && drive.due_date && drive.due_date < todayISO()) {
    return 'due_passed';
  }
  return drive.status || 'active';
}

function statusBadgeStyle(status) {
  switch (status) {
    case 'active': return { bg: '#dcfce7', color: '#15803d', label: 'Active' };
    case 'due_passed': return { bg: '#fef3c7', color: '#b45309', label: 'Due Passed' };
    case 'draft': return { bg: '#e2e8f0', color: '#475569', label: 'Draft' };
    case 'completed': return { bg: '#dbeafe', color: '#1d4ed8', label: 'Completed' };
    case 'archived': return { bg: '#f1f5f9', color: '#64748b', label: 'Archived' };
    default: return { bg: '#f1f5f9', color: '#475569', label: status };
  }
}

function getParticipantCalc(p, paidTotal) {
  const expected = Number(p.expected_amount) || 0;
  const paid = Number(paidTotal) || 0;
  if (p.is_exempted) {
    return { expected, paid, remaining: 0, status: 'Exempted', bg: '#f1f5f9', color: '#64748b' };
  }
  const rem = expected - paid;
  if (paid === 0 && expected > 0) {
    return { expected, paid, remaining: rem, status: 'Unpaid', bg: '#fee2e2', color: '#b91c1c' };
  }
  if (rem > 0) {
    return { expected, paid, remaining: rem, status: 'Partial', bg: '#fef3c7', color: '#b45309' };
  }
  if (rem < 0) {
    return { expected, paid, remaining: rem, status: 'Excess', bg: '#ede9fe', color: '#6d28d9' };
  }
  return { expected, paid, remaining: 0, status: 'Paid', bg: '#dcfce7', color: '#15803d' };
}

function downloadCSV(filename, headers, rows) {
  const esc = v => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? '"' + s.replace(/"/g, '""') + '"'
      : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function openPrintWindow(title, bodyHtml) {
  const w = window.open('', '_blank', 'width=850,height=950');
  if (!w) return alert('Please allow pop-ups to print A4 sheet.');
  w.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Times New Roman", Times, serif; color: #000; margin: 0; font-size: 13px; }
  h1, h2, h3 { margin: 0; text-align: center; }
  .header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 14px; }
  .header h1 { font-size: 18px; letter-spacing: 0.4px; }
  .header p { margin: 3px 0 0; font-size: 12.5px; }
  .meta { display: flex; justify-content: space-between; margin-bottom: 12px; font-size: 12.5px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  th, td { border: 1px solid #000; padding: 5px 6px; text-align: center; }
  td.left, th.left { text-align: left; }
  th { background: #f2f2f2; font-weight: bold; }
  .sig { display: flex; justify-content: space-between; margin-top: 38px; font-size: 12.5px; }
  .sig div { text-align: center; min-width: 160px; border-top: 1px solid #000; padding-top: 4px; }
  .receipt-box { border: 1.5px solid #000; padding: 18px; max-width: 680px; margin: 0 auto; }
  .kv { width: 100%; border-collapse: collapse; margin: 12px 0; }
  .kv td { border: 1px solid #000; padding: 7px 10px; text-align: left; }
  .kv td.k { width: 34%; font-weight: bold; background: #f5f5f5; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}

export default function CollectionsModule({ onBack, user }) {
  const role = String(user?.role || '').toLowerCase();
  const isStudent = role === 'student';
  const isAdmin = ['admin', 'principal', 'coordinator'].includes(role);
  const { allClasses, allowedClasses, loading: accessLoading } = useClassAccess(user);

  const sortedAllClasses = useMemo(() => sortClassList(allClasses), [allClasses]);
  const sortedAllowedClasses = useMemo(
    () => sortClassList(isAdmin ? allClasses : allowedClasses),
    [isAdmin, allClasses, allowedClasses]
  );
  const canAccessStaffView = isAdmin || sortedAllowedClasses.length > 0;
  const userIdStr = String(user?.staff_id || user?.id || '').trim();
  const userNameStr = String(user?.name || 'Admin').trim();

  const [tab, setTab] = useState('collect'); // collect | create | reports | history | manage
  const [collectMode, setCollectMode] = useState('bulk'); // bulk | counter
  const [loading, setLoading] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [msg, setMsg] = useState('');

  // Core data
  const [drives, setDrives] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [allStaff, setAllStaff] = useState([]);
  const [selectedDriveId, setSelectedDriveId] = useState('');
  const [participants, setParticipants] = useState([]);
  const [payments, setPayments] = useState([]);
  const [paymentCountMap, setPaymentCountMap] = useState({});
  const [participantCountMap, setParticipantCountMap] = useState({});
  const [collectedSumMap, setCollectedSumMap] = useState({});
  const [auditLogs, setAuditLogs] = useState([]);

  // Student self view
  const [myItems, setMyItems] = useState([]);
  const [myReceipts, setMyReceipts] = useState([]);

  // Create New Collection state
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Coupon');
  const [customCategory, setCustomCategory] = useState('');
  const [newAudience, setNewAudience] = useState('students');
  const [classScopeMode, setClassScopeMode] = useState('all'); // all | selected
  const [pickedClasses, setPickedClasses] = useState([]);
  const [newDefaultAmt, setNewDefaultAmt] = useState('');
  const [newStartDate, setNewStartDate] = useState(todayISO());
  const [newDueDate, setNewDueDate] = useState('');
  const [newDesc, setNewDesc] = useState('');

  // Collect — Bulk Entry state
  const [bulkGroupFilter, setBulkGroupFilter] = useState('ALL');
  const [bulkStatusFilter, setBulkStatusFilter] = useState('ALL');
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkDate, setBulkDate] = useState(todayISO());
  const [bulkMode, setBulkMode] = useState('Cash');
  const [draftAmounts, setDraftAmounts] = useState({});
  const [quickDefaultInput, setQuickDefaultInput] = useState('');
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  // Collect — Quick Counter state
  const [counterSearch, setCounterSearch] = useState('');
  const [counterSelectedPid, setCounterSelectedPid] = useState('');
  const [counterAmt, setCounterAmt] = useState('');
  const [counterDate, setCounterDate] = useState(todayISO());
  const [counterMode, setCounterMode] = useState('Cash');
  const [counterRef, setCounterRef] = useState('');
  const [counterRemarks, setCounterRemarks] = useState('');
  const [lastReceipt, setLastReceipt] = useState(null);

  // Reports state
  const [reportDriveId, setReportDriveId] = useState('');
  const [reportScopeFilter, setReportScopeFilter] = useState('ALL'); // ALL | admin | class
  const [reportView, setReportView] = useState('summary'); // summary | participants | unpaid | receipts
  const [reportClassFilter, setReportClassFilter] = useState('ALL');
  const [allPayMeta, setAllPayMeta] = useState([]);
  const [reportMode, setReportMode] = useState('single'); // single | combined
  const [combinedIncludeCompleted, setCombinedIncludeCompleted] = useState(false);
  const [combinedClassFilter, setCombinedClassFilter] = useState('ALL');
  const [reportParticipants, setReportParticipants] = useState([]);
  const [reportPayments, setReportPayments] = useState([]);
  const [editingReceipt, setEditingReceipt] = useState(null);
  const [editRecAmt, setEditRecAmt] = useState('');
  const [editRecDate, setEditRecDate] = useState('');
  const [editRecMode, setEditRecMode] = useState('Cash');
  const [editRecRef, setEditRecRef] = useState('');
  const [editRecRemarks, setEditRecRemarks] = useState('');

  // History state
  const [histAudience, setHistAudience] = useState('students');
  const [histClass, setHistClass] = useState('');
  const [histPersonId, setHistPersonId] = useState('');
  const [histRows, setHistRows] = useState([]);

  // Manage state
  const [manageStatusFilter, setManageStatusFilter] = useState('ALL');
  const [manageScopeFilter, setManageScopeFilter] = useState('ALL');
  const [dueEditDrive, setDueEditDrive] = useState(null);
  const [dueEditDate, setDueEditDate] = useState('');
  const [dueEditReason, setDueEditReason] = useState('');
  const [deleteTargetDrive, setDeleteTargetDrive] = useState(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showAudit, setShowAudit] = useState(false);

  useEffect(() => {
    if (!isAdmin && sortedAllowedClasses.length > 0 && pickedClasses.length === 0) {
      setPickedClasses(sortedAllowedClasses);
      setClassScopeMode('selected');
    }
  }, [isAdmin, sortedAllowedClasses]);

  useEffect(() => {
    if (isStudent) {
      loadStudentSelfView();
    } else if (!accessLoading && canAccessStaffView) {
      loadBaseData();
    }
  }, [isStudent, accessLoading, canAccessStaffView]);

  async function logAudit(driveId, driveTitle, action, details) {
    try {
      await supabase.from('collection_audit_logs').insert({
        drive_id: driveId || null,
        drive_title: driveTitle || '',
        action,
        details: details || '',
        actor_name: userNameStr,
        actor_role: role
      });
    } catch {}
  }

  async function loadStudentSelfView() {
    const admNo = String(user?.id || '').trim();
    if (!admNo) return;
    setLoading(true);
    setSetupError('');
    try {
      const [partRes, payRes, driveRes] = await Promise.all([
        supabase.from('collection_participants').select('*').eq('participant_id', admNo),
        supabase.from('collection_payments').select('*').eq('participant_id', admNo).order('payment_date', { ascending: false }),
        supabase.from('collection_drives').select('*').order('created_at', { ascending: false })
      ]);
      if (driveRes.error && String(driveRes.error.message || '').includes('collection_drives')) {
        setSetupError('Collections tables are not created in Supabase yet.');
        setLoading(false);
        return;
      }
      const dMap = new Map((driveRes.data || []).map(d => [d.id, d]));
      const payByDrive = {};
      (payRes.data || []).forEach(p => {
        payByDrive[p.drive_id] = (payByDrive[p.drive_id] || 0) + (Number(p.amount) || 0);
      });
      const list = (partRes.data || [])
        .map(p => {
          const drive = dMap.get(p.drive_id);
          if (!drive || drive.status === 'draft') return null;
          const calc = getParticipantCalc(p, payByDrive[p.drive_id] || 0);
          return { ...p, drive, ...calc };
        })
        .filter(Boolean);
      setMyItems(list);
      setMyReceipts(payRes.data || []);
    } catch {
      setMyItems([]);
    } finally {
      setLoading(false);
    }
  }

  async function loadBaseData() {
    setLoading(true);
    setSetupError('');
    try {
      const [driveRes, stRes, sfRes, partMetaRes, payMetaRes, logRes] = await Promise.all([
        supabase.from('collection_drives').select('*').order('created_at', { ascending: false }),
        supabase.from('students').select('adm_no, name, class_name, roll_no').order('roll_no', { ascending: true, nullsFirst: false }).order('name'),
        supabase.from('staff').select('staff_id, name, role').order('name'),
        supabase.from('collection_participants').select('drive_id, group_name'),
        supabase.from('collection_payments').select('id, drive_id, amount, group_name, is_handed_over').limit(5000),
        supabase.from('collection_audit_logs').select('*').order('created_at', { ascending: false }).limit(40)
      ]);

      if (driveRes.error) {
        setSetupError('Collections database tables not found. Please run the Step 1 SQL in Supabase SQL Editor first.');
        setLoading(false);
        return;
      }

      const cleanStudents = (stRes.data || []).filter(s => {
        const c = String(s.class_name || '').toUpperCase();
        return c && c !== 'ALUMNI' && c !== 'TRANSFERRED';
      });
      setAllStudents(cleanStudents);
      setAllStaff(sfRes.data || []);
      setAuditLogs(logRes.data || []);

      const pCounts = {};
      (partMetaRes.data || []).forEach(r => {
        pCounts[r.drive_id] = (pCounts[r.drive_id] || 0) + 1;
      });
      const payCounts = {};
      const paySums = {};
      (payMetaRes.data || []).forEach(r => {
        payCounts[r.drive_id] = (payCounts[r.drive_id] || 0) + 1;
        paySums[r.drive_id] = (paySums[r.drive_id] || 0) + (Number(r.amount) || 0);
      });
      setParticipantCountMap(pCounts);
      setPaymentCountMap(payCounts);
      setCollectedSumMap(paySums);
      setAllPayMeta(payMetaRes.data || []);

      const allDrives = driveRes.data || [];
      setDrives(allDrives);

      const visibleDrives = allDrives.filter(d => isDriveVisibleToUser(d));
      const activeVisible = visibleDrives.filter(d => ['active', 'due_passed'].includes(getEffectiveStatus(d)));

      if (!selectedDriveId && activeVisible.length > 0) {
        setSelectedDriveId(activeVisible[0].id);
      } else if (selectedDriveId && !activeVisible.some(d => d.id === selectedDriveId)) {
        setSelectedDriveId(activeVisible[0]?.id || '');
      }

      if (!reportDriveId && visibleDrives.length > 0) {
        setReportDriveId(visibleDrives[0].id);
      }
    } catch {
      setSetupError('Could not load Collections data.');
    } finally {
      setLoading(false);
    }
  }

  function isDriveVisibleToUser(d) {
    if (!d) return false;
    if (isAdmin) return true;
    if (d.created_by_id && userIdStr && d.created_by_id === userIdStr) return true;
    if (d.audience !== 'students') return false;
    const targets = Array.isArray(d.target_classes) ? d.target_classes : [];
    return targets.some(c => sortedAllowedClasses.includes(c));
  }

  function canManageDrive(d) {
    if (!d) return false;
    if (isAdmin) return true;
    if (d.scope === 'class') {
      if (d.created_by_id && userIdStr && d.created_by_id === userIdStr) return true;
      const targets = Array.isArray(d.target_classes) ? d.target_classes : [];
      return targets.length > 0 && targets.every(c => sortedAllowedClasses.includes(c));
    }
    return false;
  }

  const visibleDrives = useMemo(
    () => drives.filter(d => isDriveVisibleToUser(d)),
    [drives, isAdmin, sortedAllowedClasses, userIdStr]
  );

  const activeCollectDrives = useMemo(
    () => visibleDrives.filter(d => ['active', 'due_passed'].includes(getEffectiveStatus(d))),
    [visibleDrives]
  );

  const selectedDrive = useMemo(
    () => drives.find(d => d.id === selectedDriveId) || null,
    [drives, selectedDriveId]
  );

  // Load participants & payments for selected Collect drive
  useEffect(() => {
    if (!selectedDriveId || isStudent) {
      setParticipants([]);
      setPayments([]);
      return;
    }
    loadDriveRecords(selectedDriveId, 'collect');
  }, [selectedDriveId]);

  // Load participants & payments for selected Report drive
  useEffect(() => {
    if (!reportDriveId || isStudent || tab !== 'reports') return;
    loadDriveRecords(reportDriveId, 'report');
  }, [reportDriveId, tab]);

  async function loadDriveRecords(driveId, target) {
    if (!driveId) return;
    const [pRes, payRes] = await Promise.all([
      supabase.from('collection_participants').select('*').eq('drive_id', driveId),
      supabase.from('collection_payments').select('*').eq('drive_id', driveId).order('created_at', { ascending: false })
    ]);
    let pList = pRes.data || [];
    let payList = payRes.data || [];

    // Class teachers only see their assigned classes inside Admin-assigned multi-class drives
    if (!isAdmin) {
      pList = pList.filter(p => p.participant_type !== 'student' || sortedAllowedClasses.includes(p.group_name));
      payList = payList.filter(p => !p.group_name || sortedAllowedClasses.includes(p.group_name));
    }

    pList.sort((a, b) => {
      const ca = CLASS_ORDER.indexOf(a.group_name);
      const cb = CLASS_ORDER.indexOf(b.group_name);
      if (ca !== cb) {
        if (ca !== -1 && cb !== -1) return ca - cb;
        if (ca !== -1) return -1;
        if (cb !== -1) return 1;
        return String(a.group_name || '').localeCompare(String(b.group_name || ''));
      }
      const ra = a.roll_no ?? 99999;
      const rb = b.roll_no ?? 99999;
      if (ra !== rb) return ra - rb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    if (target === 'collect') {
      setParticipants(pList);
      setPayments(payList);
      setDraftAmounts({});
      setCounterSelectedPid('');
      setCounterAmt('');
      const drv = drives.find(d => d.id === driveId);
      setQuickDefaultInput(drv ? String(drv.default_amount ?? '') : '');
    } else {
      setReportParticipants(pList);
      setReportPayments(payList);
    }
  }

  // Paid totals per participant in Collect tab
  const paidByParticipant = useMemo(() => {
    const map = {};
    payments.forEach(p => {
      const k = String(p.participant_id);
      map[k] = (map[k] || 0) + (Number(p.amount) || 0);
    });
    return map;
  }, [payments]);

  const liveRollMap = useMemo(() => {
    const m = {};
    allStudents.forEach(s => {
      if (s.roll_no !== null && s.roll_no !== undefined && s.roll_no !== '') {
        m[String(s.adm_no)] = Number(s.roll_no);
      }
    });
    return m;
  }, [allStudents]);

  const sortByClassAndRoll = (list) => {
    return [...list].sort((a, b) => {
      const ca = CLASS_ORDER.indexOf(a.group_name);
      const cb = CLASS_ORDER.indexOf(b.group_name);
      if (ca !== cb) {
        if (ca !== -1 && cb !== -1) return ca - cb;
        if (ca !== -1) return -1;
        if (cb !== -1) return 1;
        return String(a.group_name || '').localeCompare(String(b.group_name || ''));
      }
      const ra = liveRollMap[String(a.participant_id)] ?? a.roll_no ?? 99999;
      const rb = liveRollMap[String(b.participant_id)] ?? b.roll_no ?? 99999;
      if (ra !== rb) return ra - rb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  };

  const enrichedParticipants = useMemo(() => {
    return sortByClassAndRoll(
      participants.map(p => {
        const calc = getParticipantCalc(p, paidByParticipant[String(p.participant_id)] || 0);
        return { ...p, ...calc };
      })
    );
  }, [participants, paidByParticipant, liveRollMap]);

  const collectGroupOptions = useMemo(() => {
    const vals = [...new Set(participants.map(p => p.group_name).filter(Boolean))];
    return selectedDrive?.audience === 'students' ? sortClassList(vals) : vals.sort();
  }, [participants, selectedDrive]);

  const filteredBulkRows = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    return enrichedParticipants.filter(p => {
      if (bulkGroupFilter !== 'ALL' && p.group_name !== bulkGroupFilter) return false;
      if (bulkStatusFilter === 'PENDING' && !(p.remaining > 0 && !p.is_exempted)) return false;
      if (bulkStatusFilter === 'PAID' && !['Paid', 'Excess'].includes(p.status)) return false;
      if (q) {
        const hit =
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.participant_id || '').toLowerCase().includes(q) ||
          String(p.group_name || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [enrichedParticipants, bulkGroupFilter, bulkStatusFilter, bulkSearch]);

  const bulkPendingSaveItems = useMemo(() => {
    return enrichedParticipants
      .map(p => ({ ...p, payNow: Number(draftAmounts[p.participant_id]) || 0 }))
      .filter(p => p.payNow > 0);
  }, [enrichedParticipants, draftAmounts]);

  const bulkTotalToSave = useMemo(
    () => bulkPendingSaveItems.reduce((acc, x) => acc + x.payNow, 0),
    [bulkPendingSaveItems]
  );

  // Counter search list
  const counterList = useMemo(() => {
    const q = counterSearch.trim().toLowerCase();
    return enrichedParticipants.filter(p => {
      if (!q) return true;
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.participant_id || '').toLowerCase().includes(q) ||
        String(p.group_name || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedParticipants, counterSearch]);

  const counterSelected = useMemo(
    () => enrichedParticipants.find(p => String(p.participant_id) === String(counterSelectedPid)) || null,
    [enrichedParticipants, counterSelectedPid]
  );

  // Eligible preview for Create New Collection
  const previewEligibleList = useMemo(() => {
    if (newAudience === 'staff' && isAdmin) {
      return allStaff.map(s => ({
        participant_type: 'staff',
        participant_id: String(s.staff_id),
        name: s.name,
        group_name: s.role || 'Staff',
        roll_no: null
      }));
    }
    const targetCls = isAdmin
      ? (classScopeMode === 'all' ? sortedAllClasses : pickedClasses)
      : (pickedClasses.length > 0 ? pickedClasses : sortedAllowedClasses);
    return allStudents
      .filter(s => targetCls.includes(s.class_name))
      .map(s => ({
        participant_type: 'student',
        participant_id: String(s.adm_no),
        name: s.name,
        group_name: s.class_name,
        roll_no: s.roll_no ?? null
      }));
  }, [newAudience, isAdmin, allStaff, allStudents, classScopeMode, sortedAllClasses, pickedClasses, sortedAllowedClasses]);

  async function getNextDriveCode() {
    const yr = new Date().getFullYear();
    const prefix = `CL-${yr}-`;
    const { data } = await supabase.from('collection_drives').select('code').ilike('code', `${prefix}%`);
    let maxNum = 0;
    (data || []).forEach(r => {
      const n = parseInt(String(r.code || '').replace(prefix, ''), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    });
    return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
  }

  async function getNextReceiptBase() {
    const yr = new Date().getFullYear();
    const prefix = `COL-${yr}-`;
    const { data } = await supabase.from('collection_payments').select('receipt_no').ilike('receipt_no', `${prefix}%`);
    let maxNum = 0;
    (data || []).forEach(r => {
      const n = parseInt(String(r.receipt_no || '').replace(prefix, ''), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    });
    return { prefix, next: maxNum + 1 };
  }

  async function handleCreateDrive(activateNow) {
    const title = newTitle.trim();
    if (!title) return alert('Please enter Collection Title.');
    const finalCategory = newCategory === 'Other' ? (customCategory.trim() || 'Other') : newCategory;
    if (previewEligibleList.length === 0) {
      return alert('No eligible participants found for the selected classes/audience.');
    }

    const dup = drives.find(d => String(d.title || '').trim().toLowerCase() === title.toLowerCase());
    if (dup && !window.confirm(`A collection named "${dup.title}" (${dup.code}) already exists. Create another one anyway?`)) {
      return;
    }

    setLoading(true);
    setMsg('');
    try {
      const code = await getNextDriveCode();
      const defAmt = Math.max(0, Number(newDefaultAmt) || 0);
      const targetClasses = newAudience === 'staff' && isAdmin
        ? []
        : (isAdmin
            ? (classScopeMode === 'all' ? sortedAllClasses : sortClassList(pickedClasses))
            : sortClassList(pickedClasses.length > 0 ? pickedClasses : sortedAllowedClasses));

      const drivePayload = {
        code,
        title,
        category: finalCategory,
        audience: isAdmin ? newAudience : 'students',
        scope: isAdmin ? 'admin' : 'class',
        target_classes: targetClasses,
        default_amount: defAmt,
        start_date: newStartDate || todayISO(),
        due_date: newDueDate || null,
        description: newDesc.trim(),
        status: activateNow ? 'active' : 'draft',
        academic_year: '2026-27',
        created_by_id: userIdStr,
        created_by_name: userNameStr,
        created_by_role: role
      };

      const { data: created, error } = await supabase
        .from('collection_drives')
        .insert(drivePayload)
        .select()
        .single();

      if (error || !created) {
        setMsg('Error creating collection: ' + (error?.message || 'Unknown error'));
        setLoading(false);
        return;
      }

      const partRows = previewEligibleList.map(p => ({
        drive_id: created.id,
        participant_type: p.participant_type,
        participant_id: p.participant_id,
        name: p.name,
        group_name: p.group_name,
        roll_no: p.roll_no,
        expected_amount: defAmt,
        is_exempted: false
      }));

      // Insert in chunks of 200 for speed & safety
      for (let i = 0; i < partRows.length; i += 200) {
        await supabase.from('collection_participants').insert(partRows.slice(i, i + 200));
      }

      await logAudit(
        created.id,
        title,
        activateNow ? 'Create & Activate Collection' : 'Save Draft Collection',
        `Code: ${code}, Audience: ${drivePayload.audience}, Eligible: ${partRows.length}, Default: ${fmtRs(defAmt)}`
      );

      setNewTitle('');
      setCustomCategory('');
      setNewDefaultAmt('');
      setNewDueDate('');
      setNewDesc('');
      await loadBaseData();
      if (activateNow) {
        setSelectedDriveId(created.id);
        setTab('collect');
        setMsg(`Collection "${title}" (${code}) activated with ${partRows.length} participants.`);
      } else {
        setTab('manage');
        setMsg(`Collection "${title}" (${code}) saved as Draft.`);
      }
    } finally {
      setLoading(false);
    }
  }

  function handleDownloadDueTemplate() {
    if (!selectedDrive) return;
    const rows = participants.map(p => ({
      'Adm No': p.participant_id,
      'Student Name': p.name,
      'Class': p.group_name || '',
      'Expected Amount': p.is_exempted ? 0 : (Number(p.expected_amount) || 0)
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Due_Upload');
    XLSX.writeFile(wb, `${selectedDrive.code}_Due_Template.xlsx`);
  }

  async function handleExcelDueUpload(e) {
    const fileObj = e.target.files?.[0];
    e.target.value = '';
    if (!fileObj || !selectedDrive || !isAdmin) return;

    try {
      const buf = await fileObj.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!rawRows || rawRows.length === 0) {
        return alert('Excel file is empty.');
      }

      const norm = k => String(k || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const idKeys = ['admno', 'admissionno', 'id', 'studentid', 'staffid', 'participantid', 'adno'];
      const amtKeys = ['expectedamount', 'amount', 'due', 'dueamount', 'depositminus', 'minus', 'balance', 'pending', 'fee'];

      const sampleKeys = Object.keys(rawRows[0] || {});
      const idCol = sampleKeys.find(k => idKeys.includes(norm(k)));
      const amtCol = sampleKeys.find(k => amtKeys.includes(norm(k)));

      if (!idCol || !amtCol) {
        return alert('Excel must have "Adm No" and "Expected Amount" (or "Amount" / "Due") columns. Use Download Template for exact format.');
      }

      const uploadedMap = new Map();
      rawRows.forEach(r => {
        const pid = String(r[idCol] ?? '').trim();
        if (!pid) return;
        const rawAmt = String(r[amtCol] ?? '').replace(/[^0-9.-]/g, '');
        const amt = Math.max(0, Math.abs(Number(rawAmt) || 0));
        uploadedMap.set(pid, amt);
      });

      const toUpdate = [];
      let dueCount = 0;
      let zeroCount = 0;
      let totalDue = 0;

      participants.forEach(p => {
        const pid = String(p.participant_id).trim();
        const amt = uploadedMap.has(pid) ? uploadedMap.get(pid) : 0;
        if (amt > 0) {
          dueCount += 1;
          totalDue += amt;
          toUpdate.push({ id: p.id, expected_amount: amt, is_exempted: false });
        } else {
          zeroCount += 1;
          toUpdate.push({ id: p.id, expected_amount: 0, is_exempted: true });
        }
      });

      if (dueCount === 0) {
        return alert('No matching students with amount > 0 found in this Excel file.');
      }

      const ok = window.confirm(
        `Upload different dues to "${selectedDrive.title}"?\n\n` +
        `• Students with Due (> ₹0): ${dueCount}\n` +
        `• Total Expected Due: ${fmtRs(totalDue)}\n` +
        `• No Due / ₹0 (Marked Exempted): ${zeroCount}`
      );
      if (!ok) return;

      setLoading(true);
      setMsg('');

      // Batch updates in parallel chunks of 25
      for (let i = 0; i < toUpdate.length; i += 25) {
        const chunk = toUpdate.slice(i, i + 25);
        await Promise.all(
          chunk.map(u =>
            supabase
              .from('collection_participants')
              .update({ expected_amount: u.expected_amount, is_exempted: u.is_exempted })
              .eq('id', u.id)
          )
        );
      }

      await logAudit(
        selectedDrive.id,
        selectedDrive.title,
        'Excel Bulk Due Upload',
        `Uploaded variable dues for ${dueCount} students (Total ${fmtRs(totalDue)}); ${zeroCount} marked No Due`
      );
      await loadDriveRecords(selectedDrive.id, 'collect');
      await loadBaseData();
      setLoading(false);
      setMsg(`Excel uploaded: ${dueCount} students updated (Total ${fmtRs(totalDue)}). Class teachers can now view & collect.`);
    } catch (err) {
      setLoading(false);
      alert('Failed to read Excel file: ' + (err?.message || 'Invalid format'));
    }
  }

  async function handleUpdateDefaultAmount() {
    if (!selectedDrive) return;
    if (!canManageDrive(selectedDrive)) return alert('Only Admin or the creator can update default amount.');
    const nextAmt = Math.max(0, Number(quickDefaultInput) || 0);
    if (!window.confirm(`Update Expected Amount to ${fmtRs(nextAmt)} for all active participants in "${selectedDrive.title}"?`)) return;

    setLoading(true);
    await Promise.all([
      supabase.from('collection_drives').update({ default_amount: nextAmt }).eq('id', selectedDrive.id),
      supabase.from('collection_participants').update({ expected_amount: nextAmt }).eq('drive_id', selectedDrive.id).eq('is_exempted', false)
    ]);
    await logAudit(selectedDrive.id, selectedDrive.title, 'Update Default Amount', `Updated expected amount to ${fmtRs(nextAmt)}`);
    await loadBaseData();
    await loadDriveRecords(selectedDrive.id, 'collect');
    setLoading(false);
    setMsg(`Updated default amount to ${fmtRs(nextAmt)} for "${selectedDrive.title}".`);
  }

  async function handleEditParticipantExpected(p) {
    if (!isAdmin || !selectedDrive) return;
    const raw = window.prompt(
      `Set Expected Due Amount (₹) for ${p.name} (${p.participant_id}):\n(Enter 0 to mark Exempted)`,
      String(p.is_exempted ? 0 : (Number(p.expected_amount) || 0))
    );
    if (raw === null) return;
    const nextAmt = Math.max(0, Number(raw) || 0);
    const nextExempt = nextAmt === 0;
    setLoading(true);
    const { error } = await supabase
      .from('collection_participants')
      .update({ expected_amount: nextAmt, is_exempted: nextExempt })
      .eq('id', p.id);
    if (error) {
      alert('Failed to update amount: ' + error.message);
    } else {
      await logAudit(
        selectedDrive.id,
        selectedDrive.title,
        'Edit Individual Due',
        `${p.name} (${p.participant_id}): ${fmtRs(nextAmt)}${nextExempt ? ' (Exempted)' : ''}`
      );
      await loadDriveRecords(selectedDrive.id, 'collect');
      setMsg(`Updated due for ${p.name} to ${fmtRs(nextAmt)}.`);
    }
    setLoading(false);
  }

  async function handleToggleExempted(p) {
    if (!selectedDrive) return;
    const nextVal = !p.is_exempted;
    await supabase.from('collection_participants').update({ is_exempted: nextVal }).eq('id', p.id);
    await logAudit(
      selectedDrive.id,
      selectedDrive.title,
      nextVal ? 'Mark Exempted' : 'Remove Exemption',
      `${p.name} (${p.participant_id})`
    );
    await loadDriveRecords(selectedDrive.id, 'collect');
  }

  function handleFillRemainingAll() {
    const next = { ...draftAmounts };
    filteredBulkRows.forEach(p => {
      if (!p.is_exempted && p.remaining > 0) {
        next[p.participant_id] = String(p.remaining);
      }
    });
    setDraftAmounts(next);
  }

  async function handleConfirmBulkSave() {
    if (!selectedDrive || bulkPendingSaveItems.length === 0) return;
    setBulkConfirmOpen(false);
    setLoading(true);
    setMsg('');
    try {
      const { prefix, next } = await getNextReceiptBase();
      const rows = bulkPendingSaveItems.map((item, idx) => ({
        receipt_no: `${prefix}${String(next + idx).padStart(4, '0')}`,
        drive_id: selectedDrive.id,
        participant_id: String(item.participant_id),
        participant_name: item.name,
        group_name: item.group_name || '',
        amount: item.payNow,
        payment_date: bulkDate || todayISO(),
        payment_mode: bulkMode,
        reference_no: '',
        remarks: 'Bulk Entry',
        recorded_by: userNameStr,
        is_handed_over: isAdmin,
        handed_over_at: isAdmin ? new Date().toISOString() : null,
        handed_over_to: isAdmin ? userNameStr : ''
      }));

      const { error } = await supabase.from('collection_payments').insert(rows);
      if (error) {
        setMsg('Error saving payments: ' + error.message);
      } else {
        await logAudit(
          selectedDrive.id,
          selectedDrive.title,
          'Bulk Collection Entry',
          `${rows.length} participants, Total ${fmtRs(bulkTotalToSave)}, Mode: ${bulkMode}, Date: ${bulkDate}`
        );
        setDraftAmounts({});
        await loadDriveRecords(selectedDrive.id, 'collect');
        await loadBaseData();
        setMsg(`Saved ${rows.length} payments totaling ${fmtRs(bulkTotalToSave)}.`);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCounterSave() {
    if (!selectedDrive || !counterSelected) return alert('Select a participant first.');
    const amt = Number(counterAmt) || 0;
    if (amt <= 0) return alert('Enter a valid amount greater than 0.');

    setLoading(true);
    setMsg('');
    try {
      const { prefix, next } = await getNextReceiptBase();
      const receiptNo = `${prefix}${String(next).padStart(4, '0')}`;
      const row = {
        receipt_no: receiptNo,
        drive_id: selectedDrive.id,
        participant_id: String(counterSelected.participant_id),
        participant_name: counterSelected.name,
        group_name: counterSelected.group_name || '',
        amount: amt,
        payment_date: counterDate || todayISO(),
        payment_mode: counterMode,
        reference_no: counterRef.trim(),
        remarks: counterRemarks.trim(),
        recorded_by: userNameStr,
        is_handed_over: isAdmin,
        handed_over_at: isAdmin ? new Date().toISOString() : null,
        handed_over_to: isAdmin ? userNameStr : ''
      };
      const { error } = await supabase.from('collection_payments').insert(row);
      if (error) {
        setMsg('Error saving receipt: ' + error.message);
      } else {
        await logAudit(
          selectedDrive.id,
          selectedDrive.title,
          'Counter Payment Entry',
          `${receiptNo}: ${counterSelected.name} (${counterSelected.participant_id}) - ${fmtRs(amt)} via ${counterMode}`
        );
        setLastReceipt({ ...row, drive_title: selectedDrive.title, drive_code: selectedDrive.code });
        setCounterAmt('');
        setCounterRef('');
        setCounterRemarks('');
        await loadDriveRecords(selectedDrive.id, 'collect');
        await loadBaseData();
        setMsg(`Receipt ${receiptNo} saved for ${counterSelected.name} (${fmtRs(amt)}).`);
      }
    } finally {
      setLoading(false);
    }
  }

  function printReceiptA4(r, driveObj) {
    const dTitle = r.drive_title || driveObj?.title || 'Collection';
    const dCode = r.drive_code || driveObj?.code || '';
    const html = `
      <div class="receipt-box">
        <div class="header">
          <h1>NOORUL HIDAYA ISLAMIC ACADEMY</h1>
          <p>Collection Payment Receipt</p>
        </div>
        <div class="meta">
          <div><strong>Receipt No:</strong> ${r.receipt_no}</div>
          <div><strong>Date:</strong> ${r.payment_date}</div>
        </div>
        <table class="kv">
          <tr><td class="k">Collection Drive</td><td>${dTitle} ${dCode ? '(' + dCode + ')' : ''}</td></tr>
          <tr><td class="k">Participant Name</td><td><strong>${r.participant_name}</strong></td></tr>
          <tr><td class="k">ID / Admission No</td><td>${r.participant_id}</td></tr>
          <tr><td class="k">Class / Role</td><td>${r.group_name || '-'}</td></tr>
          <tr><td class="k">Amount Received</td><td><strong style="font-size:15px;">${fmtRs(r.amount)}</strong></td></tr>
          <tr><td class="k">Payment Mode</td><td>${r.payment_mode}${r.reference_no ? ' (Ref: ' + r.reference_no + ')' : ''}</td></tr>
          <tr><td class="k">Remarks</td><td>${r.remarks || '-'}</td></tr>
          <tr><td class="k">Prepared By</td><td>${r.recorded_by || userNameStr}</td></tr>
        </table>
        <div class="sig">
          <div>Prepared By</div>
          <div>Authorized Signature</div>
        </div>
      </div>`;
    openPrintWindow(`Receipt_${r.receipt_no}`, html);
  }

  // Reports computed data
  const reportDrive = useMemo(
    () => drives.find(d => d.id === reportDriveId) || null,
    [drives, reportDriveId]
  );

  const reportPaidMap = useMemo(() => {
    const m = {};
    reportPayments.forEach(p => {
      const k = String(p.participant_id);
      m[k] = (m[k] || 0) + (Number(p.amount) || 0);
    });
    return m;
  }, [reportPayments]);

  const reportEnriched = useMemo(() => {
    return sortByClassAndRoll(
      reportParticipants.map(p => ({
        ...p,
        ...getParticipantCalc(p, reportPaidMap[String(p.participant_id)] || 0)
      }))
    );
  }, [reportParticipants, reportPaidMap, liveRollMap]);

  const reportGroupOptions = useMemo(() => {
    const vals = [...new Set(reportEnriched.map(p => p.group_name).filter(Boolean))];
    return reportDrive?.audience === 'students' ? sortClassList(vals) : vals.sort();
  }, [reportEnriched, reportDrive]);

  const reportActiveList = useMemo(() => {
    if (reportClassFilter === 'ALL') return reportEnriched;
    return reportEnriched.filter(p => p.group_name === reportClassFilter);
  }, [reportEnriched, reportClassFilter]);

  const reportActivePayments = useMemo(() => {
    if (reportClassFilter === 'ALL') return reportPayments;
    return reportPayments.filter(r => r.group_name === reportClassFilter);
  }, [reportPayments, reportClassFilter]);

  const reportStats = useMemo(() => {
    let eligible = 0, paid = 0, partial = 0, unpaid = 0, expected = 0, collected = 0, remaining = 0;
    reportActiveList.forEach(p => {
      if (!p.is_exempted) eligible += 1;
      if (['Paid', 'Excess'].includes(p.status)) paid += 1;
      else if (p.status === 'Partial') partial += 1;
      else if (p.status === 'Unpaid') unpaid += 1;
      if (!p.is_exempted) expected += p.expected;
      collected += p.paid;
      if (p.remaining > 0) remaining += p.remaining;
    });
    const pct = expected > 0 ? Math.round((collected / expected) * 100) : (eligible > 0 ? Math.round((paid / eligible) * 100) : 0);
    return { eligible, paid, partial, unpaid, expected, collected, remaining, pct };
  }, [reportActiveList]);

  const reportGroupSummary = useMemo(() => {
    const map = {};
    reportEnriched.forEach(p => {
      const g = p.group_name || 'Other';
      if (!map[g]) {
        map[g] = { group: g, eligible: 0, paid: 0, partial: 0, unpaid: 0, expected: 0, collected: 0, remaining: 0 };
      }
      if (!p.is_exempted) {
        map[g].eligible += 1;
        map[g].expected += p.expected;
      }
      if (['Paid', 'Excess'].includes(p.status)) map[g].paid += 1;
      else if (p.status === 'Partial') map[g].partial += 1;
      else if (p.status === 'Unpaid') map[g].unpaid += 1;
      map[g].collected += p.paid;
      if (p.remaining > 0) map[g].remaining += p.remaining;
    });
    const keys = reportDrive?.audience === 'students' ? sortClassList(Object.keys(map)) : Object.keys(map).sort();
    return keys.map(k => {
      const row = map[k];
      const pct = row.expected > 0 ? Math.round((row.collected / row.expected) * 100) : (row.eligible > 0 ? Math.round((row.paid / row.eligible) * 100) : 0);
      return { ...row, pct };
    });
  }, [reportEnriched, reportDrive]);

  const reportUnpaidRows = useMemo(
    () => reportActiveList.filter(p => !p.is_exempted && p.remaining > 0),
    [reportActiveList]
  );

  function openEditReceipt(r) {
    if (!isAdmin) return;
    setEditingReceipt(r);
    setEditRecAmt(String(r.amount ?? ''));
    setEditRecDate(r.payment_date || todayISO());
    setEditRecMode(r.payment_mode || 'Cash');
    setEditRecRef(r.reference_no || '');
    setEditRecRemarks(r.remarks || '');
  }

  async function handleSaveReceiptEdit() {
    if (!isAdmin || !editingReceipt) return;
    const newAmt = Number(editRecAmt);
    if (!newAmt || newAmt <= 0) return alert('Enter a valid amount greater than 0.');
    setLoading(true);
    const { error } = await supabase
      .from('collection_payments')
      .update({
        amount: newAmt,
        payment_date: editRecDate || editingReceipt.payment_date,
        payment_mode: editRecMode || 'Cash',
        reference_no: editRecRef.trim(),
        remarks: editRecRemarks.trim()
      })
      .eq('id', editingReceipt.id);

    if (error) {
      alert('Failed to update receipt: ' + error.message);
    } else {
      await logAudit(
        editingReceipt.drive_id,
        reportDrive?.title || '',
        'Admin Edit Receipt',
        `${editingReceipt.receipt_no} (${editingReceipt.participant_name}): ${fmtRs(editingReceipt.amount)} -> ${fmtRs(newAmt)} | Mode: ${editRecMode}`
      );
      setEditingReceipt(null);
      await loadDriveRecords(reportDriveId, 'report');
      if (selectedDriveId === reportDriveId) await loadDriveRecords(selectedDriveId, 'collect');
      await loadBaseData();
      setMsg(`Receipt ${editingReceipt.receipt_no} updated.`);
    }
    setLoading(false);
  }

  async function handleDeleteReceipt(r) {
    if (!isAdmin) return;
    if (!window.confirm(`Delete wrong receipt ${r.receipt_no} (${r.participant_name} - ${fmtRs(r.amount)})?`)) return;
    setLoading(true);
    const { error } = await supabase.from('collection_payments').delete().eq('id', r.id);
    if (error) {
      alert('Failed to delete receipt: ' + error.message);
    } else {
      await logAudit(
        r.drive_id,
        reportDrive?.title || '',
        'Admin Delete Receipt',
        `Deleted ${r.receipt_no} (${r.participant_name}) - ${fmtRs(r.amount)}`
      );
      await loadDriveRecords(reportDriveId, 'report');
      if (selectedDriveId === reportDriveId) await loadDriveRecords(selectedDriveId, 'collect');
      await loadBaseData();
      setMsg(`Receipt ${r.receipt_no} deleted.`);
    }
    setLoading(false);
  }

  const collectHandoverStats = useMemo(() => {
    let total = 0, given = 0, inHand = 0;
    payments.forEach(p => {
      const amt = Number(p.amount) || 0;
      total += amt;
      if (p.is_handed_over) given += amt;
      else inHand += amt;
    });
    return { total, given, inHand };
  }, [payments]);

  const reportHandoverByGroup = useMemo(() => {
    const map = {};
    reportActivePayments.forEach(r => {
      const g = r.group_name || 'Other';
      if (!map[g]) map[g] = { group: g, total: 0, given: 0, inHand: 0, pendingIds: [], pendingCount: 0 };
      const amt = Number(r.amount) || 0;
      map[g].total += amt;
      if (r.is_handed_over) {
        map[g].given += amt;
      } else {
        map[g].inHand += amt;
        map[g].pendingIds.push(r.id);
        map[g].pendingCount += 1;
      }
    });
    const keys = reportDrive?.audience === 'students' ? sortClassList(Object.keys(map)) : Object.keys(map).sort();
    return keys.map(k => map[k]);
  }, [reportActivePayments, reportDrive]);

  const reportTotalInHand = useMemo(
    () => reportHandoverByGroup.reduce((a, b) => a + b.inHand, 0),
    [reportHandoverByGroup]
  );

  async function handleMarkClassHandover(groupRow) {
    if (!isAdmin || !groupRow || groupRow.pendingIds.length === 0) return;
    if (!window.confirm(`Confirm receiving ${fmtRs(groupRow.inHand)} (${groupRow.pendingCount} entries) from ${groupRow.group}?`)) return;
    setLoading(true);
    const nowIso = new Date().toISOString();
    const { error } = await supabase
      .from('collection_payments')
      .update({
        is_handed_over: true,
        handed_over_at: nowIso,
        handed_over_to: userNameStr
      })
      .in('id', groupRow.pendingIds);

    if (error) {
      alert('Error updating handover: ' + error.message);
    } else {
      await logAudit(
        reportDriveId,
        reportDrive?.title || '',
        'Cash Received by Admin',
        `Received ${fmtRs(groupRow.inHand)} from ${groupRow.group} (${groupRow.pendingCount} receipts)`
      );
      await loadDriveRecords(reportDriveId, 'report');
      if (selectedDriveId === reportDriveId) await loadDriveRecords(selectedDriveId, 'collect');
      setMsg(`Marked ${fmtRs(groupRow.inHand)} from ${groupRow.group} as Received.`);
    }
    setLoading(false);
  }

  // ==================== COMBINED ALL-COLLECTIONS CASH REPORT ====================
  const combinedDrives = useMemo(() => {
    const allowedStatuses = combinedIncludeCompleted
      ? ['active', 'due_passed', 'completed']
      : ['active', 'due_passed'];
    return (drives || []).filter(d => isDriveVisibleToUser(d) && allowedStatuses.includes(getEffectiveStatus(d)));
  }, [drives, combinedIncludeCompleted, isAdmin, sortedAllowedClasses, userIdStr]);

  const combinedDriveMap = useMemo(() => {
    const m = {};
    combinedDrives.forEach(d => { m[d.id] = d; });
    return m;
  }, [combinedDrives]);

  const combinedPayments = useMemo(() => {
    const allowedSet = new Set((sortedAllowedClasses || []).map(c => String(c).trim().toUpperCase()));
    return allPayMeta.filter(p => {
      if (!combinedDriveMap[p.drive_id]) return false;
      if (isAdmin) return true;
      return allowedSet.has(String(p.group_name || '').trim().toUpperCase());
    });
  }, [allPayMeta, combinedDriveMap, isAdmin, sortedAllowedClasses]);

  const combinedClassOptions = useMemo(() => {
    const vals = [...new Set(combinedPayments.map(p => p.group_name).filter(Boolean))];
    return sortClassList(vals);
  }, [combinedPayments]);

  const combinedScopedPayments = useMemo(() => {
    if (!isAdmin || combinedClassFilter === 'ALL') return combinedPayments;
    return combinedPayments.filter(p => p.group_name === combinedClassFilter);
  }, [combinedPayments, isAdmin, combinedClassFilter]);

  const combinedTotals = useMemo(() => {
    let total = 0, given = 0, inHand = 0;
    const pendingRows = [];
    combinedScopedPayments.forEach(p => {
      const amt = Number(p.amount) || 0;
      total += amt;
      if (p.is_handed_over) {
        given += amt;
      } else {
        inHand += amt;
        pendingRows.push(p);
      }
    });
    return { total, given, inHand, pendingRows };
  }, [combinedScopedPayments]);

  const combinedByClass = useMemo(() => {
    const map = {};
    combinedPayments.forEach(p => {
      const g = p.group_name || 'Other';
      if (!map[g]) map[g] = { group: g, driveSet: new Set(), total: 0, given: 0, inHand: 0, pendingRows: [] };
      const amt = Number(p.amount) || 0;
      map[g].driveSet.add(p.drive_id);
      map[g].total += amt;
      if (p.is_handed_over) {
        map[g].given += amt;
      } else {
        map[g].inHand += amt;
        map[g].pendingRows.push(p);
      }
    });
    const keys = sortClassList(Object.keys(map));
    return keys.map(k => ({
      group: k,
      driveCount: map[k].driveSet.size,
      total: map[k].total,
      given: map[k].given,
      inHand: map[k].inHand,
      pendingRows: map[k].pendingRows
    }));
  }, [combinedPayments]);

  const combinedByDrive = useMemo(() => {
    const map = {};
    combinedDrives.forEach(d => {
      map[d.id] = { driveId: d.id, title: d.title, code: d.code, total: 0, given: 0, inHand: 0, pendingRows: [] };
    });
    combinedScopedPayments.forEach(p => {
      if (!map[p.drive_id]) return;
      const amt = Number(p.amount) || 0;
      map[p.drive_id].total += amt;
      if (p.is_handed_over) {
        map[p.drive_id].given += amt;
      } else {
        map[p.drive_id].inHand += amt;
        map[p.drive_id].pendingRows.push(p);
      }
    });
    return combinedDrives.map(d => map[d.id]).filter(Boolean);
  }, [combinedDrives, combinedScopedPayments]);

  async function handleReceiveCombined(label, pendingRows) {
    if (!isAdmin || !pendingRows || pendingRows.length === 0) return;
    const totalAmt = pendingRows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    if (!window.confirm(`Confirm receiving ${fmtRs(totalAmt)} (${pendingRows.length} entries) for ${label}?`)) return;

    setLoading(true);
    const nowIso = new Date().toISOString();
    const ids = pendingRows.map(r => r.id);
    let failed = null;

    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const { error } = await supabase
        .from('collection_payments')
        .update({ is_handed_over: true, handed_over_at: nowIso, handed_over_to: userNameStr })
        .in('id', chunk);
      if (error) {
        failed = error;
        break;
      }
    }

    if (failed) {
      alert('Failed to update handover: ' + failed.message);
    } else {
      const byDrive = {};
      pendingRows.forEach(r => {
        if (!byDrive[r.drive_id]) byDrive[r.drive_id] = { amt: 0, cnt: 0 };
        byDrive[r.drive_id].amt += Number(r.amount) || 0;
        byDrive[r.drive_id].cnt += 1;
      });
      for (const [dId, info] of Object.entries(byDrive)) {
        await logAudit(
          dId,
          combinedDriveMap[dId]?.title || '',
          'Combined Cash Received',
          `Received ${fmtRs(info.amt)} (${info.cnt} entries) for ${label}`
        );
      }
      await loadBaseData();
      if (reportDriveId) await loadDriveRecords(reportDriveId, 'report');
      if (selectedDriveId) await loadDriveRecords(selectedDriveId, 'collect');
      setMsg(`Received ${fmtRs(totalAmt)} for ${label}.`);
    }
    setLoading(false);
  }

  function copyCombinedWhatsApp() {
    const scopeLabel = !isAdmin
      ? (sortedAllowedClasses.length === 1 ? `CLASS ${sortedAllowedClasses[0]}` : 'MY CLASS')
      : (combinedClassFilter === 'ALL' ? 'ALL CLASSES' : `CLASS ${combinedClassFilter}`);
    const lines = [
      '*NOORUL HIDAYA ISLAMIC ACADEMY*',
      `*ALL COLLECTIONS CASH SUMMARY - ${scopeLabel}*`,
      combinedIncludeCompleted ? '(Active + Completed Collections)' : '(Active Collections Only)',
      '--------------------------------'
    ];
    if (isAdmin && combinedClassFilter === 'ALL') {
      lines.push('*CLASS-WISE SUMMARY:*');
      combinedByClass.forEach((c, i) => {
        lines.push(`${i + 1}. *${c.group}* - Coll: ${fmtRs(c.total)} | Given: ${fmtRs(c.given)} | In Hand: ${fmtRs(c.inHand)}`);
      });
      lines.push('--------------------------------');
      lines.push('*COLLECTION-WISE TOTALS:*');
      combinedByDrive.forEach((d, i) => {
        lines.push(`${i + 1}. ${d.title} - Coll: ${fmtRs(d.total)} | Given: ${fmtRs(d.given)} | In Hand: ${fmtRs(d.inHand)}`);
      });
    } else {
      combinedByDrive.forEach((d, i) => {
        lines.push(`${i + 1}. *${d.title}*`);
        lines.push(`   Collected: ${fmtRs(d.total)} | Given: ${fmtRs(d.given)} | In Hand: ${fmtRs(d.inHand)}`);
      });
    }
    lines.push('--------------------------------');
    lines.push(`*TOTAL COLLECTED:* ${fmtRs(combinedTotals.total)}`);
    lines.push(`*GIVEN TO ADMIN:* ${fmtRs(combinedTotals.given)}`);
    lines.push(`*CASH IN HAND:* ${fmtRs(combinedTotals.inHand)}`);

    navigator.clipboard?.writeText(lines.join('\n')).then(
      () => setMsg('Combined cash report copied for WhatsApp!'),
      () => alert('Could not copy automatically.')
    );
  }

  function printCombinedA4() {
    const box = document.getElementById('nhia-combined-report-box');
    if (!box) return;
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return alert('Allow popups to print.');
    w.document.write(`<!doctype html><html><head><title>All Collections Cash Summary</title><style>
      body{font-family:Arial,sans-serif;padding:20px;color:#0f172a}
      table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}
      th,td{border:1px solid #cbd5e1;padding:6px 8px}
      th{background:#1e293b;color:#fff}
      button{display:none !important}
    </style></head><body>${box.innerHTML}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  }

  function exportCombinedExcel() {
    const wb = XLSX.utils.book_new();
    if (isAdmin && combinedClassFilter === 'ALL') {
      const classRows = combinedByClass.map((c, i) => ({
        'Sl': i + 1,
        'Class': c.group,
        'Collections': c.driveCount,
        'Collected': c.total,
        'Given to Admin': c.given,
        'Cash in Hand': c.inHand
      }));
      classRows.push({
        'Sl': '',
        'Class': 'TOTAL',
        'Collections': combinedDrives.length,
        'Collected': combinedTotals.total,
        'Given to Admin': combinedTotals.given,
        'Cash in Hand': combinedTotals.inHand
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(classRows), 'Class_Summary');
    }
    const driveRows = combinedByDrive.map((d, i) => ({
      'Sl': i + 1,
      'Collection': d.title,
      'Collected': d.total,
      'Given to Admin': d.given,
      'Cash in Hand': d.inHand
    }));
    driveRows.push({
      'Sl': '',
      'Collection': 'TOTAL',
      'Collected': combinedTotals.total,
      'Given to Admin': combinedTotals.given,
      'Cash in Hand': combinedTotals.inHand
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(driveRows), 'Collection_Breakup');
    const suffix = isAdmin ? combinedClassFilter : (sortedAllowedClasses[0] || 'MyClass');
    XLSX.writeFile(wb, `NHIA_All_Collections_${suffix}.xlsx`);
  }

  function copyReportWhatsApp() {
    if (!reportDrive) return;
    let text = `NOORUL HIDAYA ISLAMIC ACADEMY\n`;
    text += `Collection: ${reportDrive.title} (${reportDrive.code})\n`;
    if (reportView === 'unpaid') {
      text += `Unpaid / Balance Follow-up (${reportUnpaidRows.length})\n\n`;
      reportUnpaidRows.forEach((p, i) => {
        text += `${i + 1}. ${p.name} (${p.group_name} | ${p.participant_id}) - Balance: ${fmtRs(p.remaining)}\n`;
      });
    } else if (reportView === 'summary') {
      text += `Summary: Collected ${fmtRs(reportStats.collected)} / ${fmtRs(reportStats.expected)} | Balance: ${fmtRs(reportStats.remaining)}\n\n`;
      reportGroupSummary.forEach(g => {
        text += `${g.group}: Paid ${g.paid}/${g.eligible} | Collected ${fmtRs(g.collected)} | Bal ${fmtRs(g.remaining)} (${g.pct}%)\n`;
      });
    } else {
      text += `Participants List (Paid: ${reportStats.paid}, Unpaid: ${reportStats.unpaid})\n\n`;
      reportActiveList.forEach((p, i) => {
        text += `${i + 1}. ${p.name} (${p.group_name}) - Paid: ${fmtRs(p.paid)} | Bal: ${fmtRs(Math.max(0, p.remaining))} [${p.status}]\n`;
      });
    }
    navigator.clipboard.writeText(text);
    setMsg('Report copied for WhatsApp (clean text).');
  }

  function printReportA4() {
    if (!reportDrive) return;
    let tableHtml = '';
    if (reportView === 'summary') {
      tableHtml = `<table><thead><tr><th>Class / Role</th><th>Eligible</th><th>Paid</th><th>Partial</th><th>Unpaid</th><th>Expected</th><th>Collected</th><th>Balance</th><th>%</th></tr></thead><tbody>${reportGroupSummary.map(g => `<tr><td>${g.group}</td><td>${g.eligible}</td><td>${g.paid}</td><td>${g.partial}</td><td>${g.unpaid}</td><td>${fmtRs(g.expected)}</td><td>${fmtRs(g.collected)}</td><td>${fmtRs(g.remaining)}</td><td>${g.pct}%</td></tr>`).join('')}</tbody></table>`;
    } else if (reportView === 'receipts') {
      tableHtml = `<table><thead><tr><th>Receipt No</th><th>Date</th><th class="left">Name</th><th>Class</th><th>Mode</th><th>Amount</th></tr></thead><tbody>${reportActivePayments.map(r => `<tr><td>${r.receipt_no}</td><td>${r.payment_date}</td><td class="left">${r.participant_name}</td><td>${r.group_name}</td><td>${r.payment_mode}</td><td>${fmtRs(r.amount)}</td></tr>`).join('')}</tbody></table>`;
    } else {
      const list = reportView === 'unpaid' ? reportUnpaidRows : reportActiveList;
      tableHtml = `<table><thead><tr><th>Sl</th><th>ID</th><th class="left">Name</th><th>Class</th><th>Expected</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>${list.map((p, i) => `<tr><td>${i + 1}</td><td>${p.participant_id}</td><td class="left">${p.name}</td><td>${p.group_name}</td><td>${fmtRs(p.expected)}</td><td>${fmtRs(p.paid)}</td><td>${fmtRs(Math.max(0, p.remaining))}</td><td>${p.status}</td></tr>`).join('')}</tbody></table>`;
    }

    const html = `
      <div class="header">
        <h1>NOORUL HIDAYA ISLAMIC ACADEMY</h1>
        <p><strong>${reportDrive.title}</strong> (${reportDrive.code}) — ${reportView.toUpperCase()} REPORT</p>
      </div>
      <div class="meta">
        <div>Date: ${todayISO()}</div>
        <div>Collected: <strong>${fmtRs(reportStats.collected)}</strong> / Expected: <strong>${fmtRs(reportStats.expected)}</strong> | Balance: <strong>${fmtRs(reportStats.remaining)}</strong></div>
      </div>
      ${tableHtml}
      <div class="sig">
        <div>Prepared By</div>
        <div>Authorized Signature</div>
      </div>`;
    openPrintWindow(`Collection_Report_${reportDrive.code}`, html);
  }

  function exportReportCSV() {
    if (!reportDrive) return;
    if (reportView === 'summary') {
      downloadCSV(
        `${reportDrive.code}_Summary.csv`,
        ['Class/Role', 'Eligible', 'Paid', 'Partial', 'Unpaid', 'Expected', 'Collected', 'Remaining', 'Percent'],
        reportGroupSummary.map(g => [g.group, g.eligible, g.paid, g.partial, g.unpaid, g.expected, g.collected, g.remaining, g.pct + '%'])
      );
    } else if (reportView === 'receipts') {
      downloadCSV(
        `${reportDrive.code}_Receipts.csv`,
        ['Receipt No', 'Date', 'ID', 'Name', 'Class/Role', 'Mode', 'Amount', 'Reference', 'Remarks', 'Recorded By'],
        reportActivePayments.map(r => [r.receipt_no, r.payment_date, r.participant_id, r.participant_name, r.group_name, r.payment_mode, r.amount, r.reference_no, r.remarks, r.recorded_by])
      );
    } else {
      const list = reportView === 'unpaid' ? reportUnpaidRows : reportActiveList;
      downloadCSV(
        `${reportDrive.code}_${reportView}.csv`,
        ['Sl', 'ID', 'Name', 'Class/Role', 'Expected', 'Paid', 'Remaining', 'Status'],
        list.map((p, i) => [i + 1, p.participant_id, p.name, p.group_name, p.expected, p.paid, Math.max(0, p.remaining), p.status])
      );
    }
  }

  // History loader
  useEffect(() => {
    if (tab !== 'history' || !histPersonId) {
      setHistRows([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const [partRes, payRes] = await Promise.all([
        supabase.from('collection_participants').select('*').eq('participant_id', histPersonId),
        supabase.from('collection_payments').select('*').eq('participant_id', histPersonId)
      ]);
      const dMap = new Map(drives.map(d => [d.id, d]));
      const payByDrive = {};
      (payRes.data || []).forEach(p => {
        payByDrive[p.drive_id] = (payByDrive[p.drive_id] || 0) + (Number(p.amount) || 0);
      });
      const rows = (partRes.data || [])
        .map(p => {
          const d = dMap.get(p.drive_id);
          if (!d) return null;
          return { ...p, drive: d, ...getParticipantCalc(p, payByDrive[p.drive_id] || 0) };
        })
        .filter(Boolean);
      if (!cancelled) setHistRows(rows);
    })();
    return () => { cancelled = true; };
  }, [tab, histPersonId, drives]);

  // Manage actions
  async function handleStatusChange(drive, nextStatus) {
    if (!canManageDrive(drive)) return alert('Not authorized for this collection.');
    if (nextStatus === 'completed') {
      const { data: parts } = await supabase.from('collection_participants').select('expected_amount, is_exempted').eq('drive_id', drive.id);
      const exp = (parts || []).filter(p => !p.is_exempted).reduce((a, b) => a + (Number(b.expected_amount) || 0), 0);
      const col = collectedSumMap[drive.id] || 0;
      if (exp > col) {
        if (!window.confirm(`"${drive.title}" still has ${fmtRs(exp - col)} pending balance. Mark as Completed anyway?`)) return;
      }
    }
    await supabase.from('collection_drives').update({ status: nextStatus }).eq('id', drive.id);
    await logAudit(drive.id, drive.title, `Status -> ${nextStatus}`, `Drive ${drive.code} marked ${nextStatus}`);
    await loadBaseData();
    setMsg(`"${drive.title}" status updated to ${nextStatus}.`);
  }

  async function handleSaveDueDate() {
    if (!dueEditDrive) return;
    if (!dueEditReason.trim()) return alert('Please enter a short reason for changing the due date.');
    await supabase.from('collection_drives').update({ due_date: dueEditDate || null }).eq('id', dueEditDrive.id);
    await logAudit(
      dueEditDrive.id,
      dueEditDrive.title,
      'Update Due Date',
      `New Due Date: ${dueEditDate || 'Removed'} | Reason: ${dueEditReason.trim()}`
    );
    setDueEditDrive(null);
    setDueEditReason('');
    await loadBaseData();
    setMsg('Due date updated and logged.');
  }

  async function handleConfirmDeleteDrive() {
    if (!deleteTargetDrive) return;
    if (deleteConfirmText.trim() !== deleteTargetDrive.title.trim()) {
      return alert('Please type the exact Collection Title to confirm deletion.');
    }
    const payCnt = paymentCountMap[deleteTargetDrive.id] || 0;
    if (payCnt > 0 && !isAdmin) {
      return alert('This collection has recorded payments and cannot be deleted. Archive it instead.');
    }
    await supabase.from('collection_drives').delete().eq('id', deleteTargetDrive.id);
    await logAudit(deleteTargetDrive.id, deleteTargetDrive.title, 'Delete Collection', `Deleted empty drive ${deleteTargetDrive.code}`);
    setDeleteTargetDrive(null);
    setDeleteConfirmText('');
    await loadBaseData();
    setMsg('Collection deleted permanently.');
  }

  // STUDENT VIEW
  if (isStudent) {
    const totExp = myItems.reduce((a, b) => a + (b.is_exempted ? 0 : b.expected), 0);
    const totPaid = myItems.reduce((a, b) => a + b.paid, 0);
    const totRem = myItems.reduce((a, b) => a + Math.max(0, b.remaining), 0);

    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <button onClick={onBack} style={{ width: 34, height: 34, borderRadius: 10, border: 'none', background: '#e0e7ff', color: '#2e44d2', display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
            <ChevronLeft size={20} />
          </button>
          <h2 style={{ fontSize: 20, fontWeight: 800 }}>My Collections</h2>
        </div>

        {setupError ? (
          <div style={{ background: '#fef2f2', color: '#b91c1c', padding: 14, borderRadius: 12, fontSize: 13 }}>{setupError}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              <div style={{ background: '#fff', padding: 12, borderRadius: 12, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 700 }}>Expected</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>{fmtRs(totExp)}</div>
              </div>
              <div style={{ background: '#fff', padding: 12, borderRadius: 12, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 700 }}>Paid</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#15803d', marginTop: 2 }}>{fmtRs(totPaid)}</div>
              </div>
              <div style={{ background: '#fff', padding: 12, borderRadius: 12, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 700 }}>Balance</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: totRem > 0 ? '#dc2626' : '#15803d', marginTop: 2 }}>{fmtRs(totRem)}</div>
              </div>
            </div>

            {myItems.length === 0 ? (
              <div style={{ background: '#fff', padding: 20, borderRadius: 14, border: '1px solid #e2e8f0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                No collections assigned yet.
              </div>
            ) : (
              myItems.map(item => (
                <div key={item.id} style={{ background: '#fff', padding: 14, borderRadius: 14, border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>{item.drive.title}</div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        {item.drive.category} {item.drive.due_date ? `• Due: ${item.drive.due_date}` : ''}
                      </div>
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 999, background: item.bg, color: item.color }}>
                      {item.status}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, paddingTop: 8, borderTop: '1px solid #f1f5f9', fontSize: 12 }}>
                    <span>Expected: <strong>{fmtRs(item.expected)}</strong></span>
                    <span>Paid: <strong style={{ color: '#15803d' }}>{fmtRs(item.paid)}</strong></span>
                    <span>Bal: <strong style={{ color: item.remaining > 0 ? '#dc2626' : '#15803d' }}>{fmtRs(Math.max(0, item.remaining))}</strong></span>
                  </div>
                </div>
              ))
            )}

            {myReceipts.length > 0 && (
              <div style={{ background: '#fff', padding: 14, borderRadius: 14, border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Recent Receipts</div>
                {myReceipts.slice(0, 10).map(r => (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <div>
                      <div style={{ fontWeight: 700 }}>{r.receipt_no}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{r.payment_date} • {r.payment_mode}</div>
                    </div>
                    <div style={{ fontWeight: 800, color: '#15803d' }}>{fmtRs(r.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // RESTRICTED NON-CLASS TEACHER VIEW
  if (!accessLoading && !canAccessStaffView) {
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <button onClick={onBack} style={{ width: 34, height: 34, borderRadius: 10, border: 'none', background: '#e0e7ff', color: '#2e44d2', display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
            <ChevronLeft size={20} />
          </button>
          <h2 style={{ fontSize: 20, fontWeight: 800 }}>Collections</h2>
        </div>
        <div style={{ background: '#fff', padding: 24, borderRadius: 14, border: '1px solid #e2e8f0', textAlign: 'center', color: '#64748b', fontSize: 13, fontWeight: 600 }}>
          Collections access is available for Admins and assigned Class Teachers.
        </div>
      </div>
    );
  }

  const reportFilteredDrives = visibleDrives.filter(d => reportScopeFilter === 'ALL' || d.scope === reportScopeFilter);
  const manageFilteredDrives = visibleDrives.filter(d => {
    const st = getEffectiveStatus(d);
    if (manageStatusFilter !== 'ALL' && st !== manageStatusFilter) return false;
    if (manageScopeFilter !== 'ALL' && d.scope !== manageScopeFilter) return false;
    return true;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* HEADER */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={onBack} style={{ width: 34, height: 34, borderRadius: 10, border: 'none', background: '#e0e7ff', color: '#2e44d2', display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
            <ChevronLeft size={20} />
          </button>
          <div>
            <h2 style={{ fontSize: 19, fontWeight: 800, margin: 0 }}>Collections</h2>
            <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
              {isAdmin ? 'Admin Mode • Assign & Track All Drives' : `Class Teacher • ${sortedAllowedClasses.join(', ')}`}
            </div>
          </div>
        </div>
        <button
          onClick={() => loadBaseData()}
          title="Refresh"
          style={{ width: 34, height: 34, borderRadius: 10, border: '1px solid #e2e8f0', background: '#fff', color: '#475569', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
        >
          <RefreshCw size={15} />
        </button>
      </div>

      {setupError && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: 12, borderRadius: 12, fontSize: 12.5, fontWeight: 600 }}>
          {setupError}
        </div>
      )}

      {msg && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{msg}</span>
          <button onClick={() => setMsg('')} style={{ background: 'none', border: 'none', color: '#1d4ed8', fontWeight: 800, cursor: 'pointer' }}>x</button>
        </div>
      )}

      {/* ROLE-BASED SUB-TABS (Admin: 4 tabs | Class Teacher: Collect & Reports only) */}
      <div style={{ display: 'grid', gridTemplateColumns: isAdmin ? 'repeat(4, 1fr)' : 'repeat(2, 1fr)', background: '#e2e8f0', padding: 4, borderRadius: 12, gap: 3 }}>
        {(isAdmin
          ? [
              { id: 'collect', label: 'Collect' },
              { id: 'create', label: '+ New' },
              { id: 'reports', label: 'Reports' },
              { id: 'manage', label: 'Manage' }
            ]
          : [
              { id: 'collect', label: 'Collect' },
              { id: 'reports', label: 'Reports' }
            ]
        ).map(t => (
          <button
            key={t.id}
            onClick={() => { setTab(t.id); setMsg(''); }}
            style={{
              padding: '9px 2px', borderRadius: 9, border: 'none', cursor: 'pointer',
              fontSize: 11, fontWeight: 800,
              background: tab === t.id ? '#fff' : 'transparent',
              color: tab === t.id ? '#2e44d2' : '#475569'
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: COLLECT (BULK + QUICK COUNTER) ==================== */}
      {tab === 'collect' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Mode Toggle */}
          <div style={{ display: 'flex', background: '#f1f5f9', padding: 4, borderRadius: 10, border: '1px solid #e2e8f0', gap: 4 }}>
            <button
              onClick={() => setCollectMode('bulk')}
              style={{
                flex: 1, padding: '8px', borderRadius: 8, border: 'none', cursor: 'pointer',
                fontSize: 12, fontWeight: 700,
                background: collectMode === 'bulk' ? '#2e44d2' : 'transparent',
                color: collectMode === 'bulk' ? '#fff' : '#475569'
              }}
            >
              All Entry (Bulk)
            </button>
            <button
              onClick={() => setCollectMode('counter')}
              style={{
                flex: 1, padding: '8px', borderRadius: 8, border: 'none', cursor: 'pointer',
                fontSize: 12, fontWeight: 700,
                background: collectMode === 'counter' ? '#2e44d2' : 'transparent',
                color: collectMode === 'counter' ? '#fff' : '#475569'
              }}
            >
              Separate Entry (Counter)
            </button>
          </div>

          {/* Active Drive Selector + Post-Creation Default Amount Update */}
          <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Active Collection Drive</label>
            <select
              value={selectedDriveId}
              onChange={e => setSelectedDriveId(e.target.value)}
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, fontSize: 13 }}
            >
              <option value="">Select Active Collection</option>
              {activeCollectDrives.map(d => (
                <option key={d.id} value={d.id}>
                  {d.title} — {fmtRs(d.default_amount)}
                </option>
              ))}
            </select>

            {selectedDrive && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{
                    fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999,
                    background: selectedDrive.scope === 'admin' ? '#e0e7ff' : '#dcfce7',
                    color: selectedDrive.scope === 'admin' ? '#2e44d2' : '#15803d'
                  }}>
                    {selectedDrive.scope === 'admin' ? 'Assigned by Admin' : 'Class Drive'}
                  </span>
                  <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                    {selectedDrive.category} {selectedDrive.due_date ? `• Due: ${selectedDrive.due_date}` : ''}
                  </span>
                </div>

                {canManageDrive(selectedDrive) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Default ₹:</span>
                    <input
                      type="number"
                      min="0"
                      value={quickDefaultInput}
                      onChange={e => setQuickDefaultInput(e.target.value)}
                      style={{ width: 72, padding: '5px 7px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, fontWeight: 700 }}
                    />
                    <button
                      type="button"
                      onClick={handleUpdateDefaultAmount}
                      style={{ padding: '5px 9px', borderRadius: 8, border: 'none', background: '#0f172a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                    >
                      Update
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedDrive && isAdmin && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 8, marginTop: 4, borderTop: '1px dashed #e2e8f0' }}>
                <button
                  type="button"
                  onClick={handleDownloadDueTemplate}
                  style={{
                    flex: 1, minWidth: 140, padding: '7px 10px', borderRadius: 8,
                    border: '1px solid #cbd5e1', background: '#f8fafc', color: '#0f172a',
                    fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5
                  }}
                >
                  <Download size={13} /> Download Excel Template
                </button>
                <label
                  style={{
                    flex: 1, minWidth: 150, padding: '7px 10px', borderRadius: 8,
                    border: '1px solid #93c5fd', background: '#eff6ff', color: '#1d4ed8',
                    fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5
                  }}
                >
                  Upload Excel (Different Dues)
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelDueUpload}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            )}
          </div>

          {selectedDrive && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7 }}>
              <div style={{ background: '#fff', padding: '9px 6px', borderRadius: 11, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>Total Collected</div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a', marginTop: 2 }}>{fmtRs(collectHandoverStats.total)}</div>
              </div>
              <div style={{ background: '#fff', padding: '9px 6px', borderRadius: 11, border: '1px solid #bbf7d0', textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: '#15803d', fontWeight: 700 }}>Given to Admin</div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: '#15803d', marginTop: 2 }}>{fmtRs(collectHandoverStats.given)}</div>
              </div>
              <div style={{ background: collectHandoverStats.inHand > 0 ? '#fffbeb' : '#f0fdf4', padding: '9px 6px', borderRadius: 11, border: collectHandoverStats.inHand > 0 ? '1px solid #fcd34d' : '1px solid #bbf7d0', textAlign: 'center' }}>
                <div style={{ fontSize: 10, color: collectHandoverStats.inHand > 0 ? '#b45309' : '#15803d', fontWeight: 800 }}>New / In Hand</div>
                <div style={{ fontSize: 13.5, fontWeight: 900, color: collectHandoverStats.inHand > 0 ? '#b45309' : '#15803d', marginTop: 2 }}>{fmtRs(collectHandoverStats.inHand)}</div>
              </div>
            </div>
          )}

          {!selectedDrive ? (
            <div style={{ background: '#fff', padding: 24, borderRadius: 14, border: '1px solid #e2e8f0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
              No active collection selected. Create one in the <strong>+ New</strong> tab.
            </div>
          ) : collectMode === 'bulk' ? (
            <>
              {/* Bulk Controls */}
              <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <select value={bulkGroupFilter} onChange={e => setBulkGroupFilter(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, fontWeight: 600 }}>
                    <option value="ALL">All {selectedDrive.audience === 'students' ? 'Classes' : 'Roles'}</option>
                    {collectGroupOptions.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                  <select value={bulkStatusFilter} onChange={e => setBulkStatusFilter(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, fontWeight: 600 }}>
                    <option value="ALL">All Statuses</option>
                    <option value="PENDING">Pending Only</option>
                    <option value="PAID">Fully Paid Only</option>
                  </select>
                </div>

                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: '#94a3b8' }} />
                  <input
                    type="text"
                    placeholder="Search Name / Adm No / Staff ID..."
                    value={bulkSearch}
                    onChange={e => setBulkSearch(e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px 8px 30px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12 }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input type="date" value={bulkDate} onChange={e => setBulkDate(e.target.value)} style={{ padding: 7, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, fontWeight: 600 }} />
                  <select value={bulkMode} onChange={e => setBulkMode(e.target.value)} style={{ padding: 7, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, fontWeight: 600 }}>
                    {PAYMENT_MODES.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleFillRemainingAll}
                    style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}
                  >
                    Fill Balance to Visible
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraftAmounts({})}
                    style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#f8fafc', color: '#475569', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Clear Unsaved
                  </button>
                </div>
              </div>

              {/* Bulk Table */}
              <div style={{ background: '#fff', borderRadius: 14, border: '1px solid #cbd5e1', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, whiteSpace: 'nowrap' }}>
                  <thead style={{ background: '#1e293b', color: '#fff' }}>
                    <tr>
                      <th style={{ padding: 7 }}>Sl</th>
                      <th style={{ padding: 7, textAlign: 'left' }}>Name / ID</th>
                      <th style={{ padding: 7 }}>Exp</th>
                      <th style={{ padding: 7 }}>Paid</th>
                      <th style={{ padding: 7 }}>Bal</th>
                      <th style={{ padding: 7 }}>Receive (₹)</th>
                      <th style={{ padding: 7 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBulkRows.length === 0 ? (
                      <tr><td colSpan={7} style={{ padding: 16, textAlign: 'center', color: '#64748b' }}>No matching participants.</td></tr>
                    ) : (
                      filteredBulkRows.map((p, idx) => (
                        <tr key={p.id} style={{ borderBottom: '1px solid #e2e8f0', background: p.is_exempted ? '#f8fafc' : '#fff' }}>
                          <td style={{ padding: 6, textAlign: 'center', color: '#64748b' }}>{idx + 1}</td>
                          <td style={{ padding: 6 }}>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>{p.name}</div>
                            <div style={{ fontSize: 10, color: '#64748b' }}>{p.participant_id} • {p.group_name}</div>
                          </td>
                          <td style={{ padding: 6, textAlign: 'center' }}>
                            {isAdmin ? (
                              <button
                                type="button"
                                onClick={() => handleEditParticipantExpected(p)}
                                title="Click to edit due amount"
                                style={{
                                  border: '1px dashed #94a3b8', background: '#f8fafc', color: '#0f172a',
                                  borderRadius: 6, padding: '2px 7px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer'
                                }}
                              >
                                {p.expected}
                              </button>
                            ) : (
                              p.expected
                            )}
                          </td>
                          <td style={{ padding: 6, textAlign: 'center', color: '#15803d', fontWeight: 700 }}>{p.paid}</td>
                          <td style={{ padding: 6, textAlign: 'center', color: p.remaining > 0 ? '#dc2626' : '#15803d', fontWeight: 700 }}>
                            {Math.max(0, p.remaining)}
                          </td>
                          <td style={{ padding: 6, textAlign: 'center' }}>
                            <input
                              type="number"
                              min="0"
                              disabled={p.is_exempted}
                              placeholder="0"
                              value={draftAmounts[p.participant_id] ?? ''}
                              onChange={e => setDraftAmounts(prev => ({ ...prev, [p.participant_id]: e.target.value }))}
                              style={{
                                width: 66, padding: '5px 6px', borderRadius: 7,
                                border: Number(draftAmounts[p.participant_id]) > 0 ? '1.5px solid #16a34a' : '1px solid #cbd5e1',
                                fontWeight: 700, fontSize: 12, textAlign: 'center'
                              }}
                            />
                          </td>
                          <td style={{ padding: 6, textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleToggleExempted(p)}
                              title="Click to toggle Exempted / Active"
                              style={{
                                border: 'none', borderRadius: 999, padding: '3px 8px',
                                fontSize: 10, fontWeight: 800, cursor: 'pointer',
                                background: p.bg, color: p.color
                              }}
                            >
                              {p.status}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ fontSize: 10.5, color: '#64748b', textAlign: 'center' }}>
                Tip: Tap any Status badge to toggle Exempted / Active.
              </div>

              <button
                type="button"
                disabled={loading || bulkPendingSaveItems.length === 0}
                onClick={() => setBulkConfirmOpen(true)}
                style={{
                  width: '100%', padding: 13, borderRadius: 12, border: 'none',
                  background: bulkPendingSaveItems.length > 0 ? '#16a34a' : '#cbd5e1',
                  color: '#fff', fontWeight: 800, fontSize: 13.5, cursor: bulkPendingSaveItems.length > 0 ? 'pointer' : 'not-allowed'
                }}
              >
                Save All Entries ({bulkPendingSaveItems.length} paying • {fmtRs(bulkTotalToSave)})
              </button>

              {/* Bulk Save Confirmation Modal */}
              {bulkConfirmOpen && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}>
                  <div style={{ background: '#fff', borderRadius: 16, padding: 18, width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>Confirm Bulk Collection</div>
                    <div style={{ fontSize: 12.5, color: '#334155', lineHeight: 1.6 }}>
                      <div><strong>Collection:</strong> {selectedDrive.title}</div>
                      <div><strong>Participants Paying:</strong> {bulkPendingSaveItems.length}</div>
                      <div><strong>Total Amount:</strong> <span style={{ color: '#15803d', fontWeight: 800 }}>{fmtRs(bulkTotalToSave)}</span></div>
                      <div><strong>Date & Mode:</strong> {bulkDate} ({bulkMode})</div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                      <button onClick={() => setBulkConfirmOpen(false)} style={{ flex: 1, padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
                      <button onClick={handleConfirmBulkSave} style={{ flex: 1, padding: 10, borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Confirm & Save</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* QUICK COUNTER MODE */
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: '#94a3b8' }} />
                  <input
                    type="text"
                    placeholder="Search student / staff by name or ID..."
                    value={counterSearch}
                    onChange={e => setCounterSearch(e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px 8px 30px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12 }}
                  />
                </div>

                <div style={{ maxHeight: 175, overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                  {counterList.slice(0, 40).map(p => {
                    const active = String(p.participant_id) === String(counterSelectedPid);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setCounterSelectedPid(String(p.participant_id));
                          setCounterAmt(p.remaining > 0 ? String(p.remaining) : '');
                          setLastReceipt(null);
                        }}
                        style={{
                          width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none',
                          borderBottom: '1px solid #f1f5f9', cursor: 'pointer',
                          background: active ? '#eff6ff' : '#fff',
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 12.5, color: '#0f172a' }}>{p.name}</div>
                          <div style={{ fontSize: 10.5, color: '#64748b' }}>{p.participant_id} • {p.group_name}</div>
                        </div>
                        <span style={{ fontSize: 11, fontWeight: 800, color: p.remaining > 0 ? '#dc2626' : '#15803d' }}>
                          {p.is_exempted ? 'Exempted' : p.remaining > 0 ? `Bal ${fmtRs(p.remaining)}` : 'Paid'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {counterSelected && (
                <div style={{ background: '#fff', padding: 14, borderRadius: 14, border: '1px solid #cbd5e1', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>
                    {counterSelected.name} <span style={{ fontWeight: 600, color: '#64748b', fontSize: 12 }}>({counterSelected.participant_id} • {counterSelected.group_name})</span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                    {[
                      { l: 'Expected', v: fmtRs(counterSelected.expected), c: '#0f172a' },
                      { l: 'Paid', v: fmtRs(counterSelected.paid), c: '#15803d' },
                      { l: 'Balance', v: fmtRs(Math.max(0, counterSelected.remaining)), c: counterSelected.remaining > 0 ? '#dc2626' : '#15803d' },
                      { l: 'Status', v: counterSelected.status, c: counterSelected.color }
                    ].map(card => (
                      <div key={card.l} style={{ background: '#f8fafc', padding: 8, borderRadius: 9, textAlign: 'center', border: '1px solid #e2e8f0' }}>
                        <div style={{ fontSize: 9.5, fontWeight: 700, color: '#64748b' }}>{card.l}</div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: card.c, marginTop: 2 }}>{card.v}</div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Amount (₹)</label>
                      <input type="number" min="1" value={counterAmt} onChange={e => setCounterAmt(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 8, border: '1px solid #cbd5e1', fontWeight: 800, fontSize: 14, marginTop: 2 }} />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Date</label>
                      <input type="date" value={counterDate} onChange={e => setCounterDate(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 8, border: '1px solid #cbd5e1', fontWeight: 600, fontSize: 12.5, marginTop: 2 }} />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Payment Mode</label>
                      <select value={counterMode} onChange={e => setCounterMode(e.target.value)} style={{ width: '100%', padding: 9, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12.5, fontWeight: 600, marginTop: 2 }}>
                        {PAYMENT_MODES.map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>UPI / Bank Ref (Optional)</label>
                      <input type="text" value={counterRef} onChange={e => setCounterRef(e.target.value)} placeholder="UTR / Ref No" style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 2 }} />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Remarks (Optional)</label>
                    <input type="text" value={counterRemarks} onChange={e => setCounterRemarks(e.target.value)} placeholder="Partial payment / note..." style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 2 }} />
                  </div>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleCounterSave}
                    style={{ padding: 12, borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 13.5, cursor: 'pointer' }}
                  >
                    Save Payment & Generate Receipt
                  </button>

                  {lastReceipt && (
                    <button
                      type="button"
                      onClick={() => printReceiptA4(lastReceipt, selectedDrive)}
                      style={{ padding: 10, borderRadius: 10, border: '1px solid #2e44d2', background: '#eef2ff', color: '#2e44d2', fontWeight: 800, fontSize: 12.5, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                    >
                      <Printer size={15} /> Print Receipt ({lastReceipt.receipt_no})
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CREATE NEW COLLECTION ==================== */}
      {tab === 'create' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#fff', padding: 14, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>New Collection Drive</div>
              <span style={{
                fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 999,
                background: isAdmin ? '#e0e7ff' : '#dcfce7', color: isAdmin ? '#2e44d2' : '#15803d'
              }}>
                {isAdmin ? 'Admin Assign Drive' : 'Separate Class Drive'}
              </span>
            </div>

            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Collection Title *</label>
              <input
                type="text"
                placeholder="e.g. Sibaq Coupon 2026 / Exam Fee / Study Tour"
                value={newTitle}
                onChange={e => setNewTitle(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 13, fontWeight: 600, marginTop: 3 }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Category</label>
                <select value={newCategory} onChange={e => setNewCategory(e.target.value)} style={{ width: '100%', padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5, fontWeight: 600, marginTop: 3 }}>
                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Default Amount (₹ Optional)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="0 (can set later)"
                  value={newDefaultAmt}
                  onChange={e => setNewDefaultAmt(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 13, fontWeight: 700, marginTop: 3 }}
                />
              </div>
            </div>

            {newCategory === 'Other' && (
              <input
                type="text"
                placeholder="Enter Custom Category Name..."
                value={customCategory}
                onChange={e => setCustomCategory(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5 }}
              />
            )}

            {isAdmin && (
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Target Audience</label>
                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  {['students', 'staff'].map(aud => (
                    <button
                      key={aud}
                      type="button"
                      onClick={() => setNewAudience(aud)}
                      style={{
                        flex: 1, padding: 9, borderRadius: 9, cursor: 'pointer', fontWeight: 700, fontSize: 12.5,
                        border: newAudience === aud ? '1.5px solid #2e44d2' : '1px solid #cbd5e1',
                        background: newAudience === aud ? '#eef2ff' : '#fff',
                        color: newAudience === aud ? '#2e44d2' : '#475569'
                      }}
                    >
                      {aud === 'students' ? 'Students (Classes)' : 'Active Staff'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(newAudience === 'students' || !isAdmin) && (
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>
                  {isAdmin ? 'Assign to Classes' : 'Your Assigned Class(es)'}
                </label>
                {isAdmin && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 4, marginBottom: 8 }}>
                    <button type="button" onClick={() => setClassScopeMode('all')} style={{ flex: 1, padding: 7, borderRadius: 8, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', border: classScopeMode === 'all' ? '1.5px solid #2e44d2' : '1px solid #cbd5e1', background: classScopeMode === 'all' ? '#eef2ff' : '#fff', color: classScopeMode === 'all' ? '#2e44d2' : '#475569' }}>
                      All Classes ({sortedAllClasses.length})
                    </button>
                    <button type="button" onClick={() => setClassScopeMode('selected')} style={{ flex: 1, padding: 7, borderRadius: 8, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', border: classScopeMode === 'selected' ? '1.5px solid #2e44d2' : '1px solid #cbd5e1', background: classScopeMode === 'selected' ? '#eef2ff' : '#fff', color: classScopeMode === 'selected' ? '#2e44d2' : '#475569' }}>
                      Selected Classes
                    </button>
                  </div>
                )}

                {(!isAdmin || classScopeMode === 'selected') && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {(isAdmin ? sortedAllClasses : sortedAllowedClasses).map(cls => {
                      const on = pickedClasses.includes(cls);
                      return (
                        <button
                          key={cls}
                          type="button"
                          onClick={() => setPickedClasses(prev => on ? prev.filter(x => x !== cls) : [...prev, cls])}
                          style={{
                            padding: '6px 11px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer',
                            border: on ? '1.5px solid #2e44d2' : '1px solid #cbd5e1',
                            background: on ? '#2e44d2' : '#f8fafc', color: on ? '#fff' : '#334155'
                          }}
                        >
                          {cls}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Start Date</label>
                <input type="date" value={newStartDate} onChange={e => setNewStartDate(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 3 }} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Due Date (Optional)</label>
                <input type="date" value={newDueDate} onChange={e => setNewDueDate(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 3 }} />
              </div>
            </div>

            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Description / Purpose (Optional)</label>
              <textarea rows={2} value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="Purpose or instructions..." style={{ width: '100%', boxSizing: 'border-box', padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 3 }} />
            </div>
          </div>

          {/* Live Summary Preview Card */}
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 14, padding: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1e3a8a', marginBottom: 6 }}>Live Collection Preview</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 12, color: '#1e293b' }}>
              <div>Title: <strong>{newTitle.trim() || '—'}</strong></div>
              <div>Audience: <strong>{isAdmin && newAudience === 'staff' ? 'Active Staff' : 'Students'}</strong></div>
              <div>Eligible: <strong>{previewEligibleList.length}</strong></div>
              <div>Default: <strong>{fmtRs(Number(newDefaultAmt) || 0)}</strong></div>
              <div>Due Date: <strong>{newDueDate || 'None'}</strong></div>
              <div>Est. Target: <strong style={{ color: '#15803d' }}>{fmtRs(previewEligibleList.length * (Number(newDefaultAmt) || 0))}</strong></div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleCreateDrive(true)}
              style={{ padding: 13, borderRadius: 12, border: 'none', background: '#2e44d2', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <Plus size={16} /> Create & Activate
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleCreateDrive(false)}
              style={{ padding: 13, borderRadius: 12, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}
            >
              Save Draft
            </button>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: REPORTS ==================== */}
      {tab === 'reports' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Report Mode Switcher: Single Collection vs All Collections Combined */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, background: '#e2e8f0', padding: 4, borderRadius: 11 }}>
            <button
              type="button"
              onClick={() => setReportMode('single')}
              style={{
                padding: '8px 6px', borderRadius: 8, border: 'none', cursor: 'pointer',
                fontSize: 12, fontWeight: 800,
                background: reportMode === 'single' ? '#fff' : 'transparent',
                color: reportMode === 'single' ? '#2e44d2' : '#475569'
              }}
            >
              Single Collection
            </button>
            <button
              type="button"
              onClick={() => setReportMode('combined')}
              style={{
                padding: '8px 6px', borderRadius: 8, border: 'none', cursor: 'pointer',
                fontSize: 12, fontWeight: 800,
                background: reportMode === 'combined' ? '#fff' : 'transparent',
                color: reportMode === 'combined' ? '#2e44d2' : '#475569'
              }}
            >
              All Collections (Total)
            </button>
          </div>

          {reportMode === 'single' ? (
          <>
          <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Collection Drive</label>
            <select
              value={reportDriveId}
              onChange={e => { setReportDriveId(e.target.value); setReportClassFilter('ALL'); }}
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', fontWeight: 700, fontSize: 13 }}
            >
              <option value="">Select Collection Drive</option>
              {visibleDrives.map(d => (
                <option key={d.id} value={d.id}>
                  {d.title} — {fmtRs(d.default_amount)}
                </option>
              ))}
            </select>

            {reportDrive && reportGroupOptions.length > 1 && (
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Filter by Class / Group</label>
                <select
                  value={reportClassFilter}
                  onChange={e => {
                    const val = e.target.value;
                    setReportClassFilter(val);
                    if (val !== 'ALL' && reportView === 'summary') setReportView('participants');
                    if (val === 'ALL' && reportView === 'participants' && isAdmin) setReportView('summary');
                  }}
                  style={{ width: '100%', padding: 9, borderRadius: 10, border: '1px solid #93c5fd', background: '#eff6ff', color: '#1e3a8a', fontWeight: 800, fontSize: 12.5, marginTop: 3 }}
                >
                  <option value="ALL">All Classes ({reportGroupOptions.length}) — Full Summary</option>
                  {reportGroupOptions.map(g => (
                    <option key={g} value={g}>Class {g} — Student-wise Breakdown</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {reportDrive && (
            <>
              {/* 6 Live Summary Cards (Auto-updates for Selected Class or All Classes) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7 }}>
                {[
                  { l: reportClassFilter === 'ALL' ? 'Total Eligible' : `${reportClassFilter} Eligible`, v: reportStats.eligible, c: '#0f172a' },
                  { l: 'Paid / Partial', v: `${reportStats.paid} / ${reportStats.partial}`, c: '#15803d' },
                  { l: 'Unpaid', v: reportStats.unpaid, c: '#dc2626' },
                  { l: 'Total Expected', v: fmtRs(reportStats.expected), c: '#0f172a' },
                  { l: 'Total Collected', v: fmtRs(reportStats.collected), c: '#15803d' },
                  { l: 'Total Balance', v: fmtRs(reportStats.remaining), c: '#dc2626' }
                ].map(card => (
                  <div key={card.l} style={{ background: '#fff', padding: 10, borderRadius: 11, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>{card.l}</div>
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: card.c, marginTop: 2 }}>{card.v}</div>
                  </div>
                ))}
              </div>

              {/* Clean View Switcher */}
              <div style={{ display: 'grid', gridTemplateColumns: isAdmin ? (reportClassFilter === 'ALL' ? 'repeat(5, 1fr)' : 'repeat(4, 1fr)') : 'repeat(3, 1fr)', gap: 4, background: '#e2e8f0', padding: 4, borderRadius: 10 }}>
                {[
                  ...(isAdmin && reportClassFilter === 'ALL' ? [{ id: 'summary', label: 'Summary' }] : []),
                  { id: 'participants', label: `Students (${reportActiveList.length})` },
                  { id: 'unpaid', label: `Balance (${reportUnpaidRows.length})` },
                  { id: 'receipts', label: `Receipts (${reportActivePayments.length})` },
                  ...(isAdmin ? [{ id: 'handover', label: reportTotalInHand > 0 ? 'Handover *' : 'Handover' }] : [])
                ].map(v => (
                  <button
                    key={v.id}
                    onClick={() => setReportView(v.id)}
                    style={{
                      padding: '7px 2px', borderRadius: 7, border: 'none', cursor: 'pointer',
                      fontSize: 10.5, fontWeight: 800,
                      background: reportView === v.id ? '#fff' : 'transparent',
                      color: reportView === v.id ? '#2e44d2' : '#475569'
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              {/* Printable Report Box */}
              <div id="nhia-collection-report-box" style={{ background: '#fff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 12, overflowX: 'auto' }}>
                <div style={{ textAlign: 'center', borderBottom: '2px solid #1e293b', paddingBottom: 7, marginBottom: 10 }}>
                  <div style={{ fontSize: 14, fontWeight: 900, color: '#0f172a' }}>NOORUL HIDAYA ISLAMIC ACADEMY</div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#2e44d2', marginTop: 2 }}>
                    {reportDrive.title} ({reportDrive.code}) • {reportClassFilter === 'ALL' ? 'ALL CLASSES' : `CLASS ${reportClassFilter}`}
                  </div>
                </div>

                {reportView === 'summary' && isAdmin && reportClassFilter === 'ALL' ? (
                  <>
                    <div style={{ fontSize: 10.5, color: '#64748b', marginBottom: 6, textAlign: 'center' }}>
                      Tap any class row to open student-wise paid & balance list
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, whiteSpace: 'nowrap', textAlign: 'center' }}>
                      <thead style={{ background: '#1e293b', color: '#fff' }}>
                        <tr>
                          <th style={{ padding: 6 }}>Class</th>
                          <th style={{ padding: 6 }}>Elig</th>
                          <th style={{ padding: 6 }}>Paid</th>
                          <th style={{ padding: 6 }}>Unpd</th>
                          <th style={{ padding: 6 }}>Exp</th>
                          <th style={{ padding: 6 }}>Coll</th>
                          <th style={{ padding: 6 }}>Bal</th>
                          <th style={{ padding: 6 }}>%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reportGroupSummary.map(g => (
                          <tr
                            key={g.group}
                            onClick={() => { setReportClassFilter(g.group); setReportView('participants'); }}
                            style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer' }}
                          >
                            <td style={{ padding: 7, fontWeight: 800, color: '#2e44d2', textDecoration: 'underline' }}>{g.group}</td>
                            <td style={{ padding: 7 }}>{g.eligible}</td>
                            <td style={{ padding: 7, color: '#15803d', fontWeight: 700 }}>{g.paid}</td>
                            <td style={{ padding: 7, color: '#dc2626', fontWeight: 700 }}>{g.unpaid}</td>
                            <td style={{ padding: 7 }}>{g.expected}</td>
                            <td style={{ padding: 7, color: '#15803d', fontWeight: 700 }}>{g.collected}</td>
                            <td style={{ padding: 7, color: g.remaining > 0 ? '#dc2626' : '#15803d', fontWeight: 700 }}>{g.remaining}</td>
                            <td style={{ padding: 7, fontWeight: 800 }}>{g.pct}%</td>
                          </tr>
                        ))}
                        <tr style={{ background: '#f1f5f9', fontWeight: 900, borderTop: '2px solid #1e293b' }}>
                          <td style={{ padding: 7 }}>TOTAL</td>
                          <td style={{ padding: 7 }}>{reportStats.eligible}</td>
                          <td style={{ padding: 7, color: '#15803d' }}>{reportStats.paid}</td>
                          <td style={{ padding: 7, color: '#dc2626' }}>{reportStats.unpaid}</td>
                          <td style={{ padding: 7 }}>{reportStats.expected}</td>
                          <td style={{ padding: 7, color: '#15803d' }}>{reportStats.collected}</td>
                          <td style={{ padding: 7, color: '#dc2626' }}>{reportStats.remaining}</td>
                          <td style={{ padding: 7 }}>{reportStats.pct}%</td>
                        </tr>
                      </tbody>
                    </table>
                  </>
                ) : reportView === 'handover' && isAdmin ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: reportTotalInHand > 0 ? '#fffbeb' : '#f0fdf4', padding: '8px 10px', borderRadius: 9, border: reportTotalInHand > 0 ? '1px solid #fcd34d' : '1px solid #bbf7d0', fontSize: 12 }}>
                      <span style={{ fontWeight: 700, color: '#334155' }}>Total New Cash to Receive:</span>
                      <strong style={{ fontSize: 14, color: reportTotalInHand > 0 ? '#b45309' : '#15803d' }}>{fmtRs(reportTotalInHand)}</strong>
                    </div>
                    {reportHandoverByGroup.length === 0 ? (
                      <div style={{ padding: 16, textAlign: 'center', color: '#64748b', fontSize: 12 }}>No payments recorded yet.</div>
                    ) : (
                      reportHandoverByGroup.map(g => (
                        <div key={g.group} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 11, border: '1px solid #e2e8f0', background: g.inHand > 0 ? '#fff' : '#f8fafc' }}>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 13.5, color: '#0f172a' }}>{g.group}</div>
                            <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                              Total: <strong>{fmtRs(g.total)}</strong> • Received: <strong style={{ color: '#15803d' }}>{fmtRs(g.given)}</strong>
                            </div>
                          </div>
                          {g.inHand > 0 ? (
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => handleMarkClassHandover(g)}
                              style={{ padding: '8px 12px', borderRadius: 9, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }}
                            >
                              Receive {fmtRs(g.inHand)}
                            </button>
                          ) : (
                            <span style={{ padding: '4px 10px', borderRadius: 999, background: '#dcfce7', color: '#15803d', fontSize: 11, fontWeight: 800 }}>
                              All Clear
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                ) : reportView === 'receipts' ? (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, whiteSpace: 'nowrap' }}>
                    <thead style={{ background: '#1e293b', color: '#fff' }}>
                      <tr>
                        <th style={{ padding: 6 }}>Receipt</th>
                        <th style={{ padding: 6 }}>Date</th>
                        <th style={{ padding: 6, textAlign: 'left' }}>Name</th>
                        <th style={{ padding: 6 }}>Mode</th>
                        <th style={{ padding: 6 }}>Amt</th>
                        <th style={{ padding: 6 }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportActivePayments.length === 0 ? (
                        <tr><td colSpan={6} style={{ padding: 14, textAlign: 'center', color: '#64748b' }}>No receipts recorded yet.</td></tr>
                      ) : (
                        reportActivePayments.map(r => (
                          <tr key={r.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ padding: 6, fontWeight: 700 }}>{r.receipt_no}</td>
                            <td style={{ padding: 6, textAlign: 'center' }}>{r.payment_date}</td>
                            <td style={{ padding: 6, fontWeight: 700 }}>{r.participant_name} <span style={{ color: '#64748b', fontWeight: 500 }}>({r.group_name})</span></td>
                            <td style={{ padding: 6, textAlign: 'center' }}>
                              <div>{r.payment_mode}</div>
                              <div style={{ fontSize: 9.5, fontWeight: 800, color: r.is_handed_over ? '#15803d' : '#b45309' }}>
                                {r.is_handed_over ? 'Received' : 'In Hand'}
                              </div>
                            </td>
                            <td style={{ padding: 6, textAlign: 'center', fontWeight: 800, color: '#15803d' }}>{fmtRs(r.amount)}</td>
                            <td style={{ padding: 6, textAlign: 'center' }}>
                              <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                                <button onClick={() => printReceiptA4(r, reportDrive)} style={{ border: 'none', background: '#eef2ff', color: '#2e44d2', borderRadius: 6, padding: '3px 7px', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}>
                                  Print
                                </button>
                                {isAdmin && (
                                  <>
                                    <button onClick={() => openEditReceipt(r)} style={{ border: 'none', background: '#fef3c7', color: '#b45309', borderRadius: 6, padding: '3px 7px', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}>
                                      Edit
                                    </button>
                                    <button onClick={() => handleDeleteReceipt(r)} style={{ border: 'none', background: '#fee2e2', color: '#dc2626', borderRadius: 6, padding: '3px 7px', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}>
                                      Del
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, whiteSpace: 'nowrap' }}>
                    <thead style={{ background: '#1e293b', color: '#fff' }}>
                      <tr>
                        <th style={{ padding: 6 }}>Sl</th>
                        <th style={{ padding: 6, textAlign: 'left' }}>Student Name</th>
                        <th style={{ padding: 6 }}>Class</th>
                        <th style={{ padding: 6 }}>Expected</th>
                        <th style={{ padding: 6 }}>Paid</th>
                        <th style={{ padding: 6 }}>Balance</th>
                        <th style={{ padding: 6 }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(reportView === 'unpaid' ? reportUnpaidRows : reportActiveList).map((p, i) => (
                        <tr key={p.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ padding: 6, textAlign: 'center', color: '#64748b' }}>{i + 1}</td>
                          <td style={{ padding: 6, fontWeight: 700 }}>{p.name} <span style={{ color: '#64748b', fontWeight: 500 }}>({p.participant_id})</span></td>
                          <td style={{ padding: 6, textAlign: 'center' }}>{p.group_name}</td>
                          <td style={{ padding: 6, textAlign: 'center' }}>{p.expected}</td>
                          <td style={{ padding: 6, textAlign: 'center', color: '#15803d', fontWeight: 700 }}>{p.paid}</td>
                          <td style={{ padding: 6, textAlign: 'center', color: p.remaining > 0 ? '#dc2626' : '#15803d', fontWeight: 700 }}>{Math.max(0, p.remaining)}</td>
                          <td style={{ padding: 6, textAlign: 'center' }}>
                            <span style={{ padding: '2px 7px', borderRadius: 999, fontSize: 10, fontWeight: 800, background: p.bg, color: p.color }}>{p.status}</span>
                          </td>
                        </tr>
                      ))}
                      <tr style={{ background: '#f1f5f9', fontWeight: 900, borderTop: '2px solid #1e293b' }}>
                        <td colSpan={3} style={{ padding: 7, textAlign: 'right' }}>TOTAL</td>
                        <td style={{ padding: 7, textAlign: 'center' }}>{reportStats.expected}</td>
                        <td style={{ padding: 7, textAlign: 'center', color: '#15803d' }}>{reportStats.collected}</td>
                        <td style={{ padding: 7, textAlign: 'center', color: '#dc2626' }}>{reportStats.remaining}</td>
                        <td style={{ padding: 7, textAlign: 'center' }}>{reportStats.pct}%</td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              {/* Export Bar */}
              <button
                type="button"
                onClick={copyReportWhatsApp}
                style={{ width: '100%', padding: 11, borderRadius: 11, border: 'none', background: '#22c55e', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <Copy size={15} /> Copy for WhatsApp
              </button>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                <button onClick={printReportA4} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>Print A4</button>
                <button onClick={() => exportReportPDF('nhia-collection-report-box', `${reportDrive.code}_${reportClassFilter}_${reportView}.pdf`)} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>PDF</button>
                <button onClick={() => exportReportJPEG('nhia-collection-report-box', `${reportDrive.code}_${reportClassFilter}_${reportView}.jpg`)} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#f59e0b', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>JPEG</button>
                <button onClick={exportReportCSV} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#10b981', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>Excel</button>
              </div>
            </>
          )}
          </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Controls Card */}
              <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#0f172a' }}>
                    Combined Cash Report ({combinedDrives.length} {combinedDrives.length === 1 ? 'Drive' : 'Drives'})
                  </div>
                  <div style={{ display: 'flex', gap: 4, background: '#f1f5f9', padding: 3, borderRadius: 8 }}>
                    <button
                      type="button"
                      onClick={() => setCombinedIncludeCompleted(false)}
                      style={{
                        padding: '4px 8px', borderRadius: 6, border: 'none', cursor: 'pointer',
                        fontSize: 11, fontWeight: 700,
                        background: !combinedIncludeCompleted ? '#fff' : 'transparent',
                        color: !combinedIncludeCompleted ? '#2e44d2' : '#64748b'
                      }}
                    >
                      Active Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setCombinedIncludeCompleted(true)}
                      style={{
                        padding: '4px 8px', borderRadius: 6, border: 'none', cursor: 'pointer',
                        fontSize: 11, fontWeight: 700,
                        background: combinedIncludeCompleted ? '#fff' : 'transparent',
                        color: combinedIncludeCompleted ? '#2e44d2' : '#64748b'
                      }}
                    >
                      + Completed
                    </button>
                  </div>
                </div>

                {isAdmin && (
                  <select
                    value={combinedClassFilter}
                    onChange={e => setCombinedClassFilter(e.target.value)}
                    style={{ width: '100%', padding: 9, borderRadius: 10, border: '1px solid #93c5fd', background: '#eff6ff', color: '#1e3a8a', fontWeight: 800, fontSize: 12.5 }}
                  >
                    <option value="ALL">All Classes ({combinedClassOptions.length}) - Class-wise Combined Total</option>
                    {combinedClassOptions.map(g => (
                      <option key={g} value={g}>Class {g} - Collection-wise Breakup</option>
                    ))}
                  </select>
                )}
              </div>

              {/* 3 Live Combined Cash Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7 }}>
                <div style={{ background: '#fff', padding: 10, borderRadius: 11, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>Total Collected</div>
                  <div style={{ fontSize: 14, fontWeight: 900, color: '#0f172a', marginTop: 2 }}>{fmtRs(combinedTotals.total)}</div>
                </div>
                <div style={{ background: '#fff', padding: 10, borderRadius: 11, border: '1px solid #bbf7d0', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#15803d', fontWeight: 700 }}>Given to Admin</div>
                  <div style={{ fontSize: 14, fontWeight: 900, color: '#15803d', marginTop: 2 }}>{fmtRs(combinedTotals.given)}</div>
                </div>
                <div style={{ background: combinedTotals.inHand > 0 ? '#fffbeb' : '#f0fdf4', padding: 10, borderRadius: 11, border: combinedTotals.inHand > 0 ? '1px solid #fcd34d' : '1px solid #bbf7d0', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: combinedTotals.inHand > 0 ? '#b45309' : '#15803d', fontWeight: 800 }}>Cash in Hand</div>
                  <div style={{ fontSize: 14, fontWeight: 900, color: combinedTotals.inHand > 0 ? '#b45309' : '#15803d', marginTop: 2 }}>{fmtRs(combinedTotals.inHand)}</div>
                </div>
              </div>

              {/* Printable Combined Report Box */}
              <div id="nhia-combined-report-box" style={{ background: '#fff', borderRadius: 14, border: '1px solid #cbd5e1', padding: 12, overflowX: 'auto' }}>
                <div style={{ textAlign: 'center', borderBottom: '2px solid #1e293b', paddingBottom: 7, marginBottom: 10 }}>
                  <div style={{ fontSize: 14, fontWeight: 900, color: '#0f172a' }}>NOORUL HIDAYA ISLAMIC ACADEMY</div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#2e44d2', marginTop: 2 }}>
                    ALL COLLECTIONS CASH SUMMARY - {!isAdmin ? (sortedAllowedClasses.length === 1 ? `CLASS ${sortedAllowedClasses[0]}` : 'CLASS REPORT') : (combinedClassFilter === 'ALL' ? 'ALL CLASSES' : `CLASS ${combinedClassFilter}`)}
                  </div>
                </div>

                {isAdmin && combinedClassFilter === 'ALL' ? (
                  <>
                    <div style={{ fontSize: 10.5, color: '#64748b', marginBottom: 6, textAlign: 'center' }}>
                      Tap any class row to see collection-wise breakup
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, whiteSpace: 'nowrap', textAlign: 'center' }}>
                      <thead style={{ background: '#1e293b', color: '#fff' }}>
                        <tr>
                          <th style={{ padding: 7 }}>Class</th>
                          <th style={{ padding: 7 }}>Collected</th>
                          <th style={{ padding: 7 }}>Given</th>
                          <th style={{ padding: 7 }}>In Hand</th>
                          <th style={{ padding: 7 }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {combinedByClass.length === 0 ? (
                          <tr><td colSpan={5} style={{ padding: 14, color: '#64748b' }}>No collections recorded yet.</td></tr>
                        ) : (
                          combinedByClass.map(c => (
                            <tr key={c.group} style={{ borderBottom: '1px solid #e2e8f0' }}>
                              <td
                                onClick={() => setCombinedClassFilter(c.group)}
                                style={{ padding: 7, fontWeight: 800, color: '#2e44d2', textDecoration: 'underline', cursor: 'pointer' }}
                              >
                                {c.group}
                              </td>
                              <td style={{ padding: 7, fontWeight: 700 }}>{fmtRs(c.total)}</td>
                              <td style={{ padding: 7, color: '#15803d', fontWeight: 700 }}>{fmtRs(c.given)}</td>
                              <td style={{ padding: 7, color: c.inHand > 0 ? '#b45309' : '#15803d', fontWeight: 800 }}>{fmtRs(c.inHand)}</td>
                              <td style={{ padding: 7 }}>
                                {c.inHand > 0 ? (
                                  <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => handleReceiveCombined(`Class ${c.group}`, c.pendingRows)}
                                    style={{ padding: '4px 8px', borderRadius: 7, border: 'none', background: '#16a34a', color: '#fff', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' }}
                                  >
                                    Receive
                                  </button>
                                ) : (
                                  <span style={{ padding: '2px 7px', borderRadius: 999, background: '#dcfce7', color: '#15803d', fontSize: 10, fontWeight: 800 }}>Clear</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                        {combinedByClass.length > 0 && (
                          <tr style={{ background: '#f1f5f9', fontWeight: 900, borderTop: '2px solid #1e293b' }}>
                            <td style={{ padding: 7 }}>TOTAL</td>
                            <td style={{ padding: 7 }}>{fmtRs(combinedTotals.total)}</td>
                            <td style={{ padding: 7, color: '#15803d' }}>{fmtRs(combinedTotals.given)}</td>
                            <td style={{ padding: 7, color: combinedTotals.inHand > 0 ? '#b45309' : '#15803d' }}>{fmtRs(combinedTotals.inHand)}</td>
                            <td style={{ padding: 7 }}></td>
                          </tr>
                        )}
                      </tbody>
                    </table>

                    {/* Collection-wise Grand Totals */}
                    {combinedByDrive.length > 0 && (
                      <div style={{ marginTop: 14 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: '#334155', marginBottom: 5 }}>Collection-wise Totals</div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, whiteSpace: 'nowrap' }}>
                          <thead style={{ background: '#334155', color: '#fff' }}>
                            <tr>
                              <th style={{ padding: 6, textAlign: 'left' }}>Collection</th>
                              <th style={{ padding: 6, textAlign: 'center' }}>Collected</th>
                              <th style={{ padding: 6, textAlign: 'center' }}>Given</th>
                              <th style={{ padding: 6, textAlign: 'center' }}>In Hand</th>
                            </tr>
                          </thead>
                          <tbody>
                            {combinedByDrive.map(d => (
                              <tr key={d.driveId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                                <td style={{ padding: 6, fontWeight: 700 }}>{d.title}</td>
                                <td style={{ padding: 6, textAlign: 'center', fontWeight: 700 }}>{fmtRs(d.total)}</td>
                                <td style={{ padding: 6, textAlign: 'center', color: '#15803d', fontWeight: 700 }}>{fmtRs(d.given)}</td>
                                <td style={{ padding: 6, textAlign: 'center', color: d.inHand > 0 ? '#b45309' : '#15803d', fontWeight: 800 }}>{fmtRs(d.inHand)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setCombinedClassFilter('ALL')}
                        style={{ marginBottom: 8, padding: '4px 9px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#2e44d2', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        Back to All Classes
                      </button>
                    )}
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, whiteSpace: 'nowrap' }}>
                      <thead style={{ background: '#1e293b', color: '#fff' }}>
                        <tr>
                          <th style={{ padding: 7, textAlign: 'left' }}>Collection</th>
                          <th style={{ padding: 7, textAlign: 'center' }}>Collected</th>
                          <th style={{ padding: 7, textAlign: 'center' }}>Given</th>
                          <th style={{ padding: 7, textAlign: 'center' }}>In Hand</th>
                          {isAdmin && <th style={{ padding: 7, textAlign: 'center' }}>Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {combinedByDrive.length === 0 ? (
                          <tr><td colSpan={isAdmin ? 5 : 4} style={{ padding: 14, textAlign: 'center', color: '#64748b' }}>No active collections found.</td></tr>
                        ) : (
                          combinedByDrive.map(d => (
                            <tr key={d.driveId} style={{ borderBottom: '1px solid #e2e8f0' }}>
                              <td style={{ padding: 7, fontWeight: 700 }}>{d.title}</td>
                              <td style={{ padding: 7, textAlign: 'center', fontWeight: 700 }}>{fmtRs(d.total)}</td>
                              <td style={{ padding: 7, textAlign: 'center', color: '#15803d', fontWeight: 700 }}>{fmtRs(d.given)}</td>
                              <td style={{ padding: 7, textAlign: 'center', color: d.inHand > 0 ? '#b45309' : '#15803d', fontWeight: 800 }}>{fmtRs(d.inHand)}</td>
                              {isAdmin && (
                                <td style={{ padding: 7, textAlign: 'center' }}>
                                  {d.inHand > 0 ? (
                                    <button
                                      type="button"
                                      disabled={loading}
                                      onClick={() => handleReceiveCombined(`Class ${combinedClassFilter} - ${d.title}`, d.pendingRows)}
                                      style={{ padding: '4px 8px', borderRadius: 7, border: 'none', background: '#16a34a', color: '#fff', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' }}
                                    >
                                      Receive
                                    </button>
                                  ) : (
                                    <span style={{ padding: '2px 7px', borderRadius: 999, background: '#dcfce7', color: '#15803d', fontSize: 10, fontWeight: 800 }}>Clear</span>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))
                        )}
                        <tr style={{ background: '#f1f5f9', fontWeight: 900, borderTop: '2px solid #1e293b' }}>
                          <td style={{ padding: 7 }}>TOTAL</td>
                          <td style={{ padding: 7, textAlign: 'center' }}>{fmtRs(combinedTotals.total)}</td>
                          <td style={{ padding: 7, textAlign: 'center', color: '#15803d' }}>{fmtRs(combinedTotals.given)}</td>
                          <td style={{ padding: 7, textAlign: 'center', color: combinedTotals.inHand > 0 ? '#b45309' : '#15803d' }}>{fmtRs(combinedTotals.inHand)}</td>
                          {isAdmin && <td style={{ padding: 7 }}></td>}
                        </tr>
                      </tbody>
                    </table>

                    {isAdmin && combinedTotals.inHand > 0 && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => handleReceiveCombined(`Class ${combinedClassFilter} (All Collections)`, combinedTotals.pendingRows)}
                        style={{ width: '100%', marginTop: 10, padding: 10, borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}
                      >
                        Receive All Cash in Hand ({fmtRs(combinedTotals.inHand)})
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Combined Export Bar */}
              <button
                type="button"
                onClick={copyCombinedWhatsApp}
                style={{ width: '100%', padding: 11, borderRadius: 11, border: 'none', background: '#22c55e', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <Copy size={15} /> Copy Combined Report for WhatsApp
              </button>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                <button type="button" onClick={printCombinedA4} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>Print A4</button>
                <button type="button" onClick={() => exportReportPDF('nhia-combined-report-box', `NHIA_All_Collections_${isAdmin ? combinedClassFilter : 'Class'}.pdf`)} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>PDF</button>
                <button type="button" onClick={() => exportReportJPEG('nhia-combined-report-box', `NHIA_All_Collections_${isAdmin ? combinedClassFilter : 'Class'}.jpg`)} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#f59e0b', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>JPEG</button>
                <button type="button" onClick={exportCombinedExcel} style={{ padding: 9, borderRadius: 9, border: 'none', background: '#10b981', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' }}>Excel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {isAdmin && editingReceipt && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 18, width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>Edit Receipt — {editingReceipt.receipt_no}</div>
            <div style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>
              {editingReceipt.participant_name} ({editingReceipt.group_name})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Amount (₹)</label>
                <input type="number" min="1" value={editRecAmt} onChange={e => setEditRecAmt(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontWeight: 800, fontSize: 13.5, marginTop: 2 }} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Date</label>
                <input type="date" value={editRecDate} onChange={e => setEditRecDate(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12.5, marginTop: 2 }} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Mode</label>
                <select value={editRecMode} onChange={e => setEditRecMode(e.target.value)} style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12.5, marginTop: 2 }}>
                  {PAYMENT_MODES.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Ref No</label>
                <input type="text" value={editRecRef} onChange={e => setEditRecRef(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 2 }} />
              </div>
            </div>
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>Remarks</label>
              <input type="text" value={editRecRemarks} onChange={e => setEditRecRemarks(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12, marginTop: 2 }} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button onClick={() => setEditingReceipt(null)} style={{ flex: 1, padding: 10, borderRadius: 9, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleSaveReceiptEdit} disabled={loading} style={{ flex: 1, padding: 10, borderRadius: 9, border: 'none', background: '#2e44d2', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Save Changes</button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: STUDENT / STAFF HISTORY ==================== */}
      {tab === 'history' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {isAdmin && (
              <div style={{ display: 'flex', gap: 6 }}>
                {['students', 'staff'].map(a => (
                  <button
                    key={a}
                    onClick={() => { setHistAudience(a); setHistPersonId(''); }}
                    style={{
                      flex: 1, padding: 8, borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer',
                      border: histAudience === a ? '1.5px solid #2e44d2' : '1px solid #cbd5e1',
                      background: histAudience === a ? '#eef2ff' : '#fff',
                      color: histAudience === a ? '#2e44d2' : '#475569'
                    }}
                  >
                    {a === 'students' ? 'Student History' : 'Staff History'}
                  </button>
                ))}
              </div>
            )}

            {(histAudience === 'students' || !isAdmin) ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                <select value={histClass} onChange={e => { setHistClass(e.target.value); setHistPersonId(''); }} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5, fontWeight: 700 }}>
                  <option value="">Class</option>
                  {sortedAllowedClasses.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={histPersonId} onChange={e => setHistPersonId(e.target.value)} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5, fontWeight: 600 }}>
                  <option value="">Select Student</option>
                  {allStudents.filter(s => !histClass || s.class_name === histClass).filter(s => isAdmin || sortedAllowedClasses.includes(s.class_name)).map(s => (
                    <option key={s.adm_no} value={String(s.adm_no)}>{s.name} ({s.adm_no})</option>
                  ))}
                </select>
              </div>
            ) : (
              <select value={histPersonId} onChange={e => setHistPersonId(e.target.value)} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5, fontWeight: 600 }}>
                <option value="">Select Staff Member</option>
                {allStaff.map(s => (
                  <option key={s.staff_id} value={String(s.staff_id)}>{s.name} ({s.staff_id} • {s.role})</option>
                ))}
              </select>
            )}
          </div>

          {histPersonId && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {[
                  { l: 'Drives', v: histRows.length, c: '#0f172a' },
                  { l: 'Expected', v: fmtRs(histRows.reduce((a, b) => a + (b.is_exempted ? 0 : b.expected), 0)), c: '#0f172a' },
                  { l: 'Paid', v: fmtRs(histRows.reduce((a, b) => a + b.paid, 0)), c: '#15803d' },
                  { l: 'Balance', v: fmtRs(histRows.reduce((a, b) => a + Math.max(0, b.remaining), 0)), c: '#dc2626' }
                ].map(card => (
                  <div key={card.l} style={{ background: '#fff', padding: 9, borderRadius: 10, border: '1px solid #e2e8f0', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: '#64748b', fontWeight: 700 }}>{card.l}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: card.c, marginTop: 2 }}>{card.v}</div>
                  </div>
                ))}
              </div>

              <div style={{ background: '#fff', borderRadius: 14, border: '1px solid #cbd5e1', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, whiteSpace: 'nowrap' }}>
                  <thead style={{ background: '#1e293b', color: '#fff' }}>
                    <tr>
                      <th style={{ padding: 7, textAlign: 'left' }}>Collection</th>
                      <th style={{ padding: 7 }}>Exp</th>
                      <th style={{ padding: 7 }}>Paid</th>
                      <th style={{ padding: 7 }}>Bal</th>
                      <th style={{ padding: 7 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {histRows.length === 0 ? (
                      <tr><td colSpan={5} style={{ padding: 14, textAlign: 'center', color: '#64748b' }}>No collection history found.</td></tr>
                    ) : (
                      histRows.map(r => (
                        <tr key={r.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ padding: 7 }}>
                            <div style={{ fontWeight: 700 }}>{r.drive.title}</div>
                            <div style={{ fontSize: 10, color: '#64748b' }}>{r.drive.category} • {r.drive.code}</div>
                          </td>
                          <td style={{ padding: 7, textAlign: 'center' }}>{r.expected}</td>
                          <td style={{ padding: 7, textAlign: 'center', color: '#15803d', fontWeight: 700 }}>{r.paid}</td>
                          <td style={{ padding: 7, textAlign: 'center', color: r.remaining > 0 ? '#dc2626' : '#15803d', fontWeight: 700 }}>{Math.max(0, r.remaining)}</td>
                          <td style={{ padding: 7, textAlign: 'center' }}>
                            <span style={{ padding: '2px 7px', borderRadius: 999, fontSize: 10, fontWeight: 800, background: r.bg, color: r.color }}>{r.status}</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 5: MANAGE (DUE DATE, ARCHIVE, SAFE DELETE & AUDIT) ==================== */}
      {tab === 'manage' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {['ALL', 'active', 'due_passed', 'draft', 'completed', 'archived'].map(st => (
              <button
                key={st}
                onClick={() => setManageStatusFilter(st)}
                style={{
                  padding: '5px 9px', borderRadius: 999, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  border: manageStatusFilter === st ? '1.5px solid #2e44d2' : '1px solid #cbd5e1',
                  background: manageStatusFilter === st ? '#2e44d2' : '#fff',
                  color: manageStatusFilter === st ? '#fff' : '#475569'
                }}
              >
                {st === 'ALL' ? 'All' : statusBadgeStyle(st).label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {[
              { id: 'ALL', label: 'All Scopes' },
              { id: 'admin', label: 'Admin Assigned' },
              { id: 'class', label: 'Class Drives' }
            ].map(f => (
              <button
                key={f.id}
                onClick={() => setManageScopeFilter(f.id)}
                style={{
                  flex: 1, padding: '6px 4px', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  border: manageScopeFilter === f.id ? '1.5px solid #0f172a' : '1px solid #e2e8f0',
                  background: manageScopeFilter === f.id ? '#f1f5f9' : '#fff',
                  color: '#0f172a'
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {manageFilteredDrives.length === 0 ? (
            <div style={{ background: '#fff', padding: 20, borderRadius: 14, border: '1px solid #e2e8f0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
              No collection drives in this filter.
            </div>
          ) : (
            manageFilteredDrives.map(d => {
              const eff = getEffectiveStatus(d);
              const badge = statusBadgeStyle(eff);
              const pCnt = participantCountMap[d.id] || 0;
              const payCnt = paymentCountMap[d.id] || 0;
              const colSum = collectedSumMap[d.id] || 0;
              const manageable = canManageDrive(d);

              return (
                <div key={d.id} style={{ background: '#fff', padding: 14, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>{d.title}</div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        {d.code} • {d.category} • {d.scope === 'admin' ? 'Admin Assigned' : `Class Drive (${d.created_by_name})`}
                      </div>
                      <div style={{ fontSize: 11, color: '#475569', marginTop: 3 }}>
                        Participants: <strong>{pCnt}</strong> • Payments: <strong>{payCnt}</strong> • Collected: <strong style={{ color: '#15803d' }}>{fmtRs(colSum)}</strong>
                      </div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        Due Date: <strong>{d.due_date || 'Not Set'}</strong>
                      </div>
                    </div>
                    <span style={{ fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 999, background: badge.bg, color: badge.color, whiteSpace: 'nowrap' }}>
                      {badge.label}
                    </span>
                  </div>

                  {manageable && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 6, borderTop: '1px solid #f1f5f9' }}>
                      {d.status === 'draft' && (
                        <button onClick={() => handleStatusChange(d, 'active')} style={{ padding: '6px 10px', borderRadius: 8, border: 'none', background: '#16a34a', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                          Activate
                        </button>
                      )}
                      {['active', 'due_passed'].includes(eff) && (
                        <>
                          <button onClick={() => { setDueEditDrive(d); setDueEditDate(d.due_date || ''); setDueEditReason(''); }} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#0f172a', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Calendar size={12} /> Due Date
                          </button>
                          <button onClick={() => handleStatusChange(d, 'completed')} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <CheckCircle2 size={12} /> Complete
                          </button>
                        </>
                      )}
                      {d.status !== 'archived' ? (
                        <button onClick={() => handleStatusChange(d, 'archived')} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#f8fafc', color: '#475569', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Archive size={12} /> Archive
                        </button>
                      ) : (
                        <button onClick={() => handleStatusChange(d, 'active')} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                          Reopen
                        </button>
                      )}

                      {(payCnt === 0 || isAdmin) ? (
                        <button onClick={() => { setDeleteTargetDrive(d); setDeleteConfirmText(''); }} style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Trash2 size={12} /> Delete
                        </button>
                      ) : (
                        <span style={{ padding: '5px 8px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', color: '#64748b', fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                          <ShieldCheck size={12} /> Has Payments — Archive Instead
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {/* Recent Audit Trail Toggle */}
          <button
            type="button"
            onClick={() => setShowAudit(s => !s)}
            style={{ padding: 10, borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
          >
            {showAudit ? 'Hide Audit Log' : `View Recent Audit Log (${auditLogs.length})`}
          </button>

          {showAudit && (
            <div style={{ background: '#fff', padding: 12, borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {auditLogs.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center' }}>No audit entries yet.</div>
              ) : (
                auditLogs.map(log => (
                  <div key={log.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 6, fontSize: 11.5 }}>
                    <div style={{ fontWeight: 800, color: '#0f172a' }}>{log.action} — <span style={{ color: '#2e44d2' }}>{log.drive_title}</span></div>
                    <div style={{ color: '#475569', marginTop: 1 }}>{log.details}</div>
                    <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
                      By {log.actor_name} ({log.actor_role}) • {new Date(log.created_at).toLocaleString('en-IN', { hour12: true })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Update Due Date Modal */}
          {dueEditDrive && (
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}>
              <div style={{ background: '#fff', borderRadius: 16, padding: 18, width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 800 }}>Update Due Date — {dueEditDrive.title}</div>
                <input type="date" value={dueEditDate} onChange={e => setDueEditDate(e.target.value)} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 13 }} />
                <input type="text" placeholder="Reason for update (required for audit log)" value={dueEditReason} onChange={e => setDueEditReason(e.target.value)} style={{ padding: 9, borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 12.5 }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setDueEditDrive(null)} style={{ flex: 1, padding: 10, borderRadius: 9, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
                  <button onClick={handleSaveDueDate} style={{ flex: 1, padding: 10, borderRadius: 9, border: 'none', background: '#2e44d2', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Save Due Date</button>
                </div>
              </div>
            </div>
          )}

          {/* Protected Delete Modal */}
          {deleteTargetDrive && (
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}>
              <div style={{ background: '#fff', borderRadius: 16, padding: 18, width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#dc2626' }}>Protected Delete</div>
                <div style={{ fontSize: 12.5, color: '#334155' }}>
                  Type the exact title <strong>{deleteTargetDrive.title}</strong> to permanently delete this collection (including all its participants & payment receipts):
                </div>
                <input type="text" value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)} placeholder={deleteTargetDrive.title} style={{ padding: 9, borderRadius: 9, border: '1px solid #fca5a5', fontSize: 13 }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setDeleteTargetDrive(null)} style={{ flex: 1, padding: 10, borderRadius: 9, border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
                  <button onClick={handleConfirmDeleteDrive} style={{ flex: 1, padding: 10, borderRadius: 9, border: 'none', background: '#dc2626', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Delete Permanently</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
