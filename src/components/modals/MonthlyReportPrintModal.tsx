import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  CheckSquare,
  Square,
  TrendingUp,
} from 'lucide-react';
import { useFinancial } from '../../context/FinancialContext';
import { useModalEscape } from '../../hooks/useModalEscape';
import { formatVND, formatDateVN } from '../../utils/formatters';
import { exportComprehensiveReportToExcel, exportPeriodReportToExcel } from '../../utils/exportData';
import { buildWalletCashflowSummary, resolveReportCategory } from '../../utils/transactionHelpers';
import { format, subMonths, addMonths, parse } from 'date-fns';

interface MonthlyReportPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMonth: string; // 'YYYY-MM' | 'year:YYYY' | 'all'
  availableMonths: string[];
  availableYears?: string[];
}

export const MonthlyReportPrintModal: React.FC<MonthlyReportPrintModalProps> = ({
  isOpen,
  onClose,
  initialMonth,
  availableMonths,
  availableYears = [],
}) => {
  const {
    transactions,
    accounts,
    categories,
    budgets,
    savingsGoals,
    debts,
    user,
    isPrivacyMode,
  } = useFinancial();

  const [selectedPeriod, setSelectedPeriod] = useState(initialMonth);
  const [includeTransactions, setIncludeTransactions] = useState(true);
  const [includeAccounts, setIncludeAccounts] = useState(true);
  const [revealInPrint, setRevealInPrint] = useState(false);

  useModalEscape(onClose, isOpen);

  useEffect(() => {
    if (isOpen) {
      setSelectedPeriod(initialMonth);
      setRevealInPrint(false);
    }
  }, [isOpen, initialMonth]);

  // Attach body class so @media print isolates ONLY the A4 sheet cleanly across multiple pages
  useEffect(() => {
    if (!isOpen) return;
    document.body.classList.add('monthly-report-modal-open');
    return () => {
      document.body.classList.remove('monthly-report-modal-open');
    };
  }, [isOpen]);

  const ignorePrivacy = !isPrivacyMode || revealInPrint;
  const fmtMoney = (amount: number, showSign = false) =>
    formatVND(amount, showSign, ignorePrivacy);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const isAllTime = selectedPeriod === 'all';
  const isYearMode = selectedPeriod.startsWith('year:');
  const selectedYear = isYearMode ? selectedPeriod.replace('year:', '') : '';

  const monthDate = useMemo(() => {
    if (isAllTime || isYearMode) return new Date();
    const parsed = parse(selectedPeriod, 'yyyy-MM', new Date());
    return isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [selectedPeriod, isAllTime, isYearMode]);

  const periodDisplay = isAllTime
    ? 'Toàn bộ lịch sử'
    : isYearMode
    ? `Năm ${selectedYear}`
    : `Tháng ${format(monthDate, 'MM/yyyy')}`;

  const prevPeriodKey = isYearMode
    ? String(Number(selectedYear) - 1)
    : format(subMonths(monthDate, 1), 'yyyy-MM');
  const prevPeriodDisplay = isYearMode
    ? `Năm ${Number(selectedYear) - 1}`
    : `T${format(subMonths(monthDate, 1), 'MM/yyyy')}`;

  const totalWalletBalances = useMemo(
    () => accounts.reduce((sum, a) => sum + a.balance, 0),
    [accounts]
  );
  const totalLendRemaining = useMemo(
    () =>
      (debts || [])
        .filter((d) => d.type === 'lend')
        .reduce((s, d) => s + Math.max(0, d.totalAmount - d.paidAmount), 0),
    [debts]
  );
  const totalBorrowRemaining = useMemo(
    () =>
      (debts || [])
        .filter((d) => d.type === 'borrow')
        .reduce((s, d) => s + Math.max(0, d.totalAmount - d.paidAmount), 0),
    [debts]
  );
  const totalTrueNetWorth = totalWalletBalances + totalLendRemaining - totalBorrowRemaining;

  const reportData = useMemo(() => {
    const periodTxs = (
      isAllTime
        ? [...transactions]
        : isYearMode
        ? transactions.filter((t) => t.date.startsWith(selectedYear))
        : transactions.filter((t) => t.date.startsWith(selectedPeriod))
    ).sort((a, b) => a.date.localeCompare(b.date));

    const prevTxs = isAllTime
      ? []
      : transactions.filter((t) => t.date.startsWith(prevPeriodKey));

    const calcTotals = (list: typeof transactions) => {
      let inc = 0;
      let exp = 0;
      let fees = 0;
      list.forEach((t) => {
        if (t.type === 'income') inc += t.amount;
        else if (t.type === 'expense') exp += t.amount;
        else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
          fees += t.transferFee || 0;
        }
      });
      return { income: inc, expense: exp + fees, savings: inc - (exp + fees) };
    };

    const current = calcTotals(periodTxs);
    const prev = calcTotals(prevTxs);
    const savingRate =
      current.income > 0 ? Math.max(0, Math.round((current.savings / current.income) * 100)) : 0;

    const expenseDeltaPct =
      prev.expense > 0 ? ((current.expense - prev.expense) / prev.expense) * 100 : null;
    const incomeDeltaPct =
      prev.income > 0 ? ((current.income - prev.income) / prev.income) * 100 : null;

    // Expense breakdown (separating Debt & Transfer fees)
    const expMap: Record<string, { name: string; amount: number; count: number }> = {};
    periodTxs.forEach((t) => {
      if (t.type === 'expense') {
        const resolved = resolveReportCategory(t, catMap);
        if (!expMap[resolved.id]) expMap[resolved.id] = { name: resolved.name, amount: 0, count: 0 };
        expMap[resolved.id].amount += t.amount;
        expMap[resolved.id].count += 1;
      } else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
        if (!expMap['transfer_fees']) {
          expMap['transfer_fees'] = { name: 'Phí chuyển khoản ngân hàng', amount: 0, count: 0 };
        }
        expMap['transfer_fees'].amount += t.transferFee || 0;
        expMap['transfer_fees'].count += 1;
      }
    });
    const expenseBreakdown = Object.entries(expMap)
      .map(([id, val]) => ({
        id,
        name: val.name,
        amount: val.amount,
        count: val.count,
        percent: current.expense > 0 ? ((val.amount / current.expense) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.amount - a.amount);

    // Income breakdown (separating Debt)
    const incMap: Record<string, { name: string; amount: number; count: number }> = {};
    periodTxs
      .filter((t) => t.type === 'income')
      .forEach((t) => {
        const resolved = resolveReportCategory(t, catMap);
        if (!incMap[resolved.id]) incMap[resolved.id] = { name: resolved.name, amount: 0, count: 0 };
        incMap[resolved.id].amount += t.amount;
        incMap[resolved.id].count += 1;
      });
    const incomeBreakdown = Object.entries(incMap)
      .map(([id, val]) => ({
        id,
        name: val.name,
        amount: val.amount,
        count: val.count,
        percent: current.income > 0 ? ((val.amount / current.income) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.amount - a.amount);

    // Monthly budgets (when viewing a specific month)
    const monthBudgets =
      !isAllTime && !isYearMode
        ? budgets
            .filter((b) => b.month === selectedPeriod)
            .map((b) => {
              const spent = periodTxs
                .filter((t) => t.type === 'expense' && t.categoryId === b.categoryId)
                .reduce((s, t) => s + t.amount, 0);
              const pct = b.amount > 0 ? Math.round((spent / b.amount) * 100) : 0;
              return {
                id: b.id,
                name: catMap.get(b.categoryId)?.name || 'Danh mục',
                limit: b.amount,
                spent,
                remaining: b.amount - spent,
                percent: pct,
                isOver: spent > b.amount,
              };
            })
            .sort((a, b) => b.percent - a.percent)
        : [];

    // Monthly breakdown (for Year mode or All-time mode)
    const monthlyRollupMap: Record<string, { income: number; expense: number; count: number }> = {};
    if (isYearMode) {
      for (let m = 1; m <= 12; m++) {
        const key = `${selectedYear}-${String(m).padStart(2, '0')}`;
        monthlyRollupMap[key] = { income: 0, expense: 0, count: 0 };
      }
    }
    if (isAllTime || isYearMode) {
      periodTxs.forEach((t) => {
        const mKey = t.date.slice(0, 7);
        if (!monthlyRollupMap[mKey]) monthlyRollupMap[mKey] = { income: 0, expense: 0, count: 0 };
        monthlyRollupMap[mKey].count += 1;
        if (t.type === 'income') monthlyRollupMap[mKey].income += t.amount;
        else if (t.type === 'expense') monthlyRollupMap[mKey].expense += t.amount;
        else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
          monthlyRollupMap[mKey].expense += t.transferFee || 0;
        }
      });
    }
    const monthlyRollup = Object.entries(monthlyRollupMap)
      .sort(([a], [b]) => (isYearMode ? a.localeCompare(b) : b.localeCompare(a)))
      .map(([month, v]) => {
        const [y, mm] = month.split('-');
        return {
          month,
          display: `${mm}/${y}`,
          ...v,
          savings: v.income - v.expense,
        };
      });

    // Wallet Cashflow Summary
    const walletRows = buildWalletCashflowSummary(accounts, periodTxs);

    return {
      periodTxs,
      current,
      prev,
      savingRate,
      expenseDeltaPct,
      incomeDeltaPct,
      expenseBreakdown,
      incomeBreakdown,
      monthBudgets,
      monthlyRollup,
      walletRows,
    };
  }, [
    transactions,
    budgets,
    accounts,
    selectedPeriod,
    selectedYear,
    prevPeriodKey,
    catMap,
    isAllTime,
    isYearMode,
  ]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  const handlePrevPeriod = () => {
    if (isAllTime) {
      setSelectedPeriod(availableMonths[0] || format(new Date(), 'yyyy-MM'));
    } else if (isYearMode) {
      setSelectedPeriod(`year:${Number(selectedYear) - 1}`);
    } else {
      setSelectedPeriod(format(subMonths(monthDate, 1), 'yyyy-MM'));
    }
  };

  const handleNextPeriod = () => {
    if (isAllTime) {
      setSelectedPeriod(availableMonths[0] || format(new Date(), 'yyyy-MM'));
    } else if (isYearMode) {
      setSelectedPeriod(`year:${Number(selectedYear) + 1}`);
    } else {
      setSelectedPeriod(format(addMonths(monthDate, 1), 'yyyy-MM'));
    }
  };

  // Sequential Roman Numerals for visible sections
  const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  let secIdx = 2; // I = Expense, II = Income
  const budgetRoman = reportData.monthBudgets.length > 0 ? romans[secIdx++] : '';
  const rollupRoman = (isAllTime || isYearMode) && reportData.monthlyRollup.length > 0 ? romans[secIdx++] : '';
  const walletRoman = includeAccounts && reportData.walletRows.length > 0 ? romans[secIdx++] : '';
  const goalsRoman = (isYearMode || isAllTime) && (savingsGoals.length > 0 || debts.length > 0) ? romans[secIdx++] : '';

  return createPortal(
    <div
      className="print-portal-root fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs p-0 sm:p-6 flex flex-col items-center overflow-hidden animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Floating Control Toolbar (Hidden during Print / PDF Export) */}
      <div className="no-print shrink-0 z-20 w-full max-w-4xl bg-white dark:bg-slate-900 border-b sm:border border-slate-200 dark:border-slate-700 sm:rounded-2xl shadow-lg px-3 py-2.5 sm:px-4 sm:py-3 sm:mb-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2 flex-wrap min-w-0 w-full sm:w-auto">
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1 max-w-full">
            <button
              type="button"
              onClick={handlePrevPeriod}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
              title="Kỳ trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="min-w-0 max-w-[165px] sm:max-w-none bg-transparent px-1.5 sm:px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer truncate"
            >
              <option value="all">Toàn bộ lịch sử</option>
              {availableYears.map((y) => (
                <option key={`year:${y}`} value={`year:${y}`}>
                  Cả năm {y}
                </option>
              ))}
              {isYearMode && !availableYears.includes(selectedYear) && (
                <option value={selectedPeriod}>Cả năm {selectedYear}</option>
              )}
              {!isAllTime && !isYearMode && !availableMonths.includes(selectedPeriod) && (
                <option value={selectedPeriod}>{periodDisplay}</option>
              )}
              {availableMonths.map((m) => {
                const [y, mm] = m.split('-');
                return (
                  <option key={m} value={m}>
                    Tháng {mm}/{y}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={handleNextPeriod}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Kỳ sau"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIncludeTransactions((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {includeTransactions ? (
              <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
            ) : (
              <Square className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>Kèm chi tiết giao dịch</span>
          </button>

          <button
            type="button"
            onClick={() => setIncludeAccounts((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {includeAccounts ? (
              <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
            ) : (
              <Square className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>Kèm dòng tiền ví</span>
          </button>

          {isPrivacyMode && (
            <button
              type="button"
              onClick={() => setRevealInPrint((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                revealInPrint
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
              }`}
              title="Đang bật chế độ ẩn số dư. Bấm để hiện số thật trên bản in này"
            >
              {revealInPrint ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{revealInPrint ? 'Đang hiện số để in' : 'Hiện số thật khi in'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              if (isAllTime) {
                exportComprehensiveReportToExcel(
                  transactions,
                  accounts,
                  categories,
                  budgets,
                  savingsGoals,
                  debts
                );
              } else {
                exportPeriodReportToExcel({
                  periodKey: isYearMode ? selectedYear : selectedPeriod,
                  periodDisplay,
                  transactions,
                  accounts,
                  categories,
                  budgets,
                  totalTrueNetWorth,
                });
              }
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Xuất Excel</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>In / Lưu PDF</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Đóng (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable A4 Printable Sheet Container */}
      <div className="print-scroll-area w-full max-w-4xl flex-1 min-h-0 overflow-y-auto overflow-x-hidden modal-content-scroll">
        <div className="print-sheet print-paper w-full rounded-none sm:rounded-2xl shadow-2xl border border-slate-200 p-3.5 sm:p-10 space-y-5 sm:space-y-6 mb-8 box-border">
        {/* Document Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b-2 border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-black tracking-tight print-text-dark break-words">
                {isAllTime
                  ? 'BÁO CÁO TÀI CHÍNH TỔNG HỢP (TOÀN BỘ LỊCH SỬ)'
                  : `BÁO CÁO TÀI CHÍNH ${periodDisplay.toUpperCase()}`}
              </h1>
              <p className="text-xs print-text-soft">
                MoneyFlow Personal Finance • Chủ tài khoản:{' '}
                <strong className="print-text-dark">{user?.fullName || 'Cá nhân'}</strong>
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right text-xs print-text-muted space-y-0.5">
            <div>
              Ngày lập báo cáo:{' '}
              <strong className="print-text-dark">
                {new Date().toLocaleDateString('vi-VN')}
              </strong>
            </div>
            <div>
              Tổng số giao dịch:{' '}
              <strong className="print-text-dark">{reportData.periodTxs.length} bút toán</strong>
            </div>
          </div>
        </div>

        {/* Section 1: 4 Summary KPI Cards */}
        <div className="print-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="print-card p-2.5 sm:p-3.5 rounded-xl border border-slate-200 min-w-0">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tổng thu nhập
            </div>
            <div className="text-sm sm:text-lg font-black text-emerald-700 mt-1 break-words">
              +{fmtMoney(reportData.current.income)}
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {isAllTime
                ? 'Tổng thu nhập tất cả các kỳ'
                : reportData.incomeDeltaPct !== null
                ? `${reportData.incomeDeltaPct >= 0 ? '+' : ''}${reportData.incomeDeltaPct.toFixed(1)}% so với ${prevPeriodDisplay}`
                : `Kỳ trước: ${fmtMoney(reportData.prev.income)}`}
            </div>
          </div>

          <div className="print-card p-2.5 sm:p-3.5 rounded-xl border border-slate-200 min-w-0">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tổng chi tiêu
            </div>
            <div className="text-sm sm:text-lg font-black text-rose-700 mt-1 break-words">
              -{fmtMoney(reportData.current.expense)}
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {isAllTime
                ? 'Đã bao gồm phí chuyển khoản'
                : reportData.expenseDeltaPct !== null
                ? `${reportData.expenseDeltaPct >= 0 ? '+' : ''}${reportData.expenseDeltaPct.toFixed(1)}% so với ${prevPeriodDisplay}`
                : 'Đã bao gồm phí chuyển khoản'}
            </div>
          </div>

          <div className="print-card p-2.5 sm:p-3.5 rounded-xl border border-slate-200 min-w-0">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Chênh lệch tích lũy
            </div>
            <div
              className={`text-sm sm:text-lg font-black mt-1 break-words ${
                reportData.current.savings >= 0 ? 'text-blue-700' : 'text-rose-700'
              }`}
            >
              {fmtMoney(reportData.current.savings, true)}
            </div>
            <div className="text-3xs print-text-soft mt-1">Thu nhập trừ chi tiêu</div>
          </div>

          <div className="print-card p-2.5 sm:p-3.5 rounded-xl border border-slate-200 min-w-0">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tỷ lệ tiết kiệm
            </div>
            <div className="text-sm sm:text-lg font-black print-text-dark mt-1">
              {reportData.savingRate}%
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {reportData.current.savings < 0
                ? 'Chi > Thu trong kỳ'
                : reportData.savingRate >= 20
                ? 'Đạt chuẩn (>= 20%)'
                : 'Mục tiêu khuyến nghị: 20%'}
            </div>
          </div>
        </div>

        {/* Section 2: Income & Expense Breakdown Side by Side */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Expense Breakdown */}
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              I. Cơ cấu Chi tiêu theo Danh mục
            </h2>
            {reportData.expenseBreakdown.length > 0 ? (
              <div className="w-full overflow-x-auto print:overflow-visible">
                <table className="w-full text-xs border-collapse border border-slate-200">
                  <thead>
                    <tr>
                      <th className="py-2 px-2 text-left border">Danh mục</th>
                      <th className="py-2 px-1.5 text-center border w-12">Lượt</th>
                      <th className="py-2 px-2 text-right border whitespace-nowrap">Số tiền</th>
                      <th className="py-2 px-1.5 text-right border w-12">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportData.expenseBreakdown.map((item) => (
                      <tr key={item.id}>
                        <td className="py-1.5 px-2 border font-medium print-text-dark break-words">
                          {item.name}
                        </td>
                        <td className="py-1.5 px-1.5 border text-center print-text-muted">
                          {item.count}
                        </td>
                        <td className="py-1.5 px-2 border text-right font-bold text-rose-700 whitespace-nowrap">
                          {fmtMoney(item.amount)}
                        </td>
                        <td className="py-1.5 px-1.5 border text-right print-text-muted whitespace-nowrap">
                          {item.percent}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Không có khoản chi tiêu nào trong {periodDisplay}.
              </p>
            )}
          </div>

          {/* Income Breakdown */}
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              II. Cơ cấu Nguồn thu nhập
            </h2>
            {reportData.incomeBreakdown.length > 0 ? (
              <div className="w-full overflow-x-auto print:overflow-visible">
                <table className="w-full text-xs border-collapse border border-slate-200">
                  <thead>
                    <tr>
                      <th className="py-2 px-2 text-left border">Nguồn thu</th>
                      <th className="py-2 px-1.5 text-center border w-12">Lượt</th>
                      <th className="py-2 px-2 text-right border whitespace-nowrap">Số tiền</th>
                      <th className="py-2 px-1.5 text-right border w-12">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportData.incomeBreakdown.map((item) => (
                      <tr key={item.id}>
                        <td className="py-1.5 px-2 border font-medium print-text-dark break-words">
                          {item.name}
                        </td>
                        <td className="py-1.5 px-1.5 border text-center print-text-muted">
                          {item.count}
                        </td>
                        <td className="py-1.5 px-2 border text-right font-bold text-emerald-700 whitespace-nowrap">
                          {fmtMoney(item.amount)}
                        </td>
                        <td className="py-1.5 px-1.5 border text-right print-text-muted whitespace-nowrap">
                          {item.percent}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Không có khoản thu nhập nào trong {periodDisplay}.
              </p>
            )}
          </div>
        </div>

        {/* Section 3: Budgets if configured for that month */}
        {reportData.monthBudgets.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              {budgetRoman}. Đối chiếu Ngân sách {periodDisplay}
            </h2>
            <div className="w-full overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[460px] sm:min-w-0 text-xs border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-2 px-2.5 text-left border">Danh mục</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Hạn mức</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Đã chi</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Còn lại / Vượt</th>
                    <th className="py-2 px-2.5 text-center border whitespace-nowrap">Tiến độ</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.monthBudgets.map((b) => (
                    <tr key={b.id}>
                      <td className="py-1.5 px-2.5 border font-medium print-text-dark">{b.name}</td>
                      <td className="py-1.5 px-2.5 border text-right print-text-muted whitespace-nowrap">
                        {fmtMoney(b.limit)}
                      </td>
                      <td className="py-1.5 px-2.5 border text-right font-bold print-text-dark whitespace-nowrap">
                        {fmtMoney(b.spent)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 border text-right font-bold whitespace-nowrap ${
                          b.isOver ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {b.isOver
                          ? `Vượt ${fmtMoney(Math.abs(b.remaining))}`
                          : fmtMoney(b.remaining)}
                      </td>
                      <td className="py-1.5 px-2.5 border text-center font-bold whitespace-nowrap">
                        {b.percent}% {b.isOver ? '(Vượt)' : '(Đạt)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Multi-month Rollup (Year mode or All-Time mode) */}
        {(isAllTime || isYearMode) && reportData.monthlyRollup.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              {rollupRoman}. Tổng hợp Thu - Chi qua từng tháng ({periodDisplay})
            </h2>
            <div className="w-full overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[460px] sm:min-w-0 text-xs border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-2 px-2.5 text-left border whitespace-nowrap">Tháng</th>
                    <th className="py-2 px-2 text-center border w-20 whitespace-nowrap">Giao dịch</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Tổng thu</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Tổng chi</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Tiết kiệm ròng</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.monthlyRollup.map((m) => (
                    <tr key={m.month}>
                      <td className="py-1.5 px-2.5 border font-bold print-text-dark whitespace-nowrap">
                        Tháng {m.display}
                      </td>
                      <td className="py-1.5 px-2 border text-center print-text-muted">{m.count}</td>
                      <td className="py-1.5 px-2.5 border text-right font-bold text-emerald-700 whitespace-nowrap">
                        +{fmtMoney(m.income)}
                      </td>
                      <td className="py-1.5 px-2.5 border text-right font-bold text-rose-700 whitespace-nowrap">
                        -{fmtMoney(m.expense)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 border text-right font-bold whitespace-nowrap ${
                          m.savings >= 0 ? 'text-blue-700' : 'text-rose-700'
                        }`}
                      >
                        {fmtMoney(m.savings, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Wallet Cashflow & Current Balances */}
        {includeAccounts && reportData.walletRows.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 pb-1.5">
              <h2 className="text-xs font-black uppercase tracking-wider print-text-dark">
                {walletRoman}. Dòng tiền theo Ví & Tài sản ròng hiện tại
              </h2>
              <span className="text-xs font-bold text-blue-700">
                Tài sản ròng thực tế: {fmtMoney(totalTrueNetWorth)}
              </span>
            </div>
            <div className="w-full overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[480px] sm:min-w-0 text-xs border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-2 px-2.5 text-left border whitespace-nowrap">Ví / Tài khoản</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Thu vào</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Chi ra</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Chuyển ròng</th>
                    <th className="py-2 px-2.5 text-right border whitespace-nowrap">Số dư hiện tại</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.walletRows.map((w) => {
                    const netTransfer = w.transferIn - w.transferOut;
                    return (
                      <tr key={w.accountId}>
                        <td className="py-1.5 px-2.5 border font-bold print-text-dark whitespace-nowrap">{w.name}</td>
                        <td className="py-1.5 px-2.5 border text-right text-emerald-700 font-semibold whitespace-nowrap">
                          +{fmtMoney(w.inflow)}
                        </td>
                        <td className="py-1.5 px-2.5 border text-right text-rose-700 font-semibold whitespace-nowrap">
                          -{fmtMoney(w.outflow)}
                        </td>
                        <td className="py-1.5 px-2.5 border text-right print-text-muted font-medium whitespace-nowrap">
                          {netTransfer !== 0 ? fmtMoney(netTransfer, true) : '-'}
                        </td>
                        <td className="py-1.5 px-2.5 border text-right font-black print-text-dark whitespace-nowrap">
                          {fmtMoney(w.currentBalance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Goals & Debts Summary (Year / All-Time) */}
        {(isYearMode || isAllTime) && (savingsGoals.length > 0 || debts.length > 0) && (
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              {goalsRoman}. Tình hình Sổ nợ & Mục tiêu tiết kiệm hiện tại
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="print-card p-3 rounded-xl border border-slate-200">
                <div className="text-3xs font-bold uppercase print-text-soft">Cho vay còn phải thu</div>
                <div className="text-sm font-black text-emerald-700 mt-1">
                  +{fmtMoney(totalLendRemaining)}
                </div>
              </div>
              <div className="print-card p-3 rounded-xl border border-slate-200">
                <div className="text-3xs font-bold uppercase print-text-soft">Đang đi vay còn nợ</div>
                <div className="text-sm font-black text-rose-700 mt-1">
                  -{fmtMoney(totalBorrowRemaining)}
                </div>
              </div>
              <div className="print-card p-3 rounded-xl border border-slate-200">
                <div className="text-3xs font-bold uppercase print-text-soft">
                  Mục tiêu tiết kiệm ({savingsGoals.length})
                </div>
                <div className="text-sm font-black text-blue-700 mt-1">
                  {fmtMoney(savingsGoals.reduce((s, g) => s + g.currentAmount, 0))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Detailed Transactions */}
        {includeTransactions && (
          <div className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              Chi tiết Bảng kê Giao dịch ({periodDisplay} • {reportData.periodTxs.length} giao dịch)
            </h2>
            {reportData.periodTxs.length > 0 ? (
              <div className="w-full overflow-x-auto print:overflow-visible">
                <table className="w-full min-w-[540px] sm:min-w-0 text-[11px] border-collapse border border-slate-200">
                  <thead>
                    <tr>
                      <th className="py-1.5 px-2 text-center border w-10">STT</th>
                      <th className="py-1.5 px-2 text-left border whitespace-nowrap">Ngày</th>
                      <th className="py-1.5 px-2 text-left border">Danh mục / Nguồn</th>
                      <th className="py-1.5 px-2 text-left border">Tài khoản</th>
                      <th className="py-1.5 px-2 text-left border">Ghi chú</th>
                      <th className="py-1.5 px-2 text-right border whitespace-nowrap">Số tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportData.periodTxs.map((t, idx) => {
                      const catName =
                        t.type === 'transfer'
                          ? 'Chuyển khoản nội bộ'
                          : resolveReportCategory(t, catMap).name;
                      const accName = accMap.get(t.accountId)?.name || '-';
                      return (
                        <tr key={t.id}>
                          <td className="py-1.5 px-2 border text-center print-text-soft">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2 border print-text-muted whitespace-nowrap">
                            {formatDateVN(t.date)}
                          </td>
                          <td className="py-1.5 px-2 border font-medium print-text-dark">
                            {catName}
                          </td>
                          <td className="py-1.5 px-2 border print-text-muted whitespace-nowrap">{accName}</td>
                          <td className="py-1.5 px-2 border print-text-muted break-words max-w-[200px]">
                            {t.note || '-'}
                          </td>
                          <td
                            className={`py-1.5 px-2 border text-right font-bold whitespace-nowrap ${
                              t.type === 'income'
                                ? 'text-emerald-700'
                                : t.type === 'expense'
                                ? 'text-rose-700'
                                : 'text-blue-700'
                            }`}
                          >
                            {t.type === 'income' ? '+' : t.type === 'expense' ? '-' : ''}
                            {fmtMoney(t.amount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Chưa có giao dịch phát sinh nào trong {periodDisplay}.
              </p>
            )}
          </div>
        )}

        {/* Footer signature note */}
        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-3xs print-text-soft">
          <span>Báo cáo được tổng hợp tự động từ hệ thống MoneyFlow</span>
          <span>Kỳ dữ liệu: {periodDisplay}</span>
        </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
