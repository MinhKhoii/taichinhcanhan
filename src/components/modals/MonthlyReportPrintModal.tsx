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
import { exportComprehensiveReportToExcel, exportMonthlyReportToExcel } from '../../utils/exportData';
import { format, subMonths, addMonths, parse } from 'date-fns';

interface MonthlyReportPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMonth: string; // 'YYYY-MM' | 'all'
  availableMonths: string[];
}

export const MonthlyReportPrintModal: React.FC<MonthlyReportPrintModalProps> = ({
  isOpen,
  onClose,
  initialMonth,
  availableMonths,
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

  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [includeTransactions, setIncludeTransactions] = useState(true);
  const [includeAccounts, setIncludeAccounts] = useState(true);
  const [revealInPrint, setRevealInPrint] = useState(false);

  useModalEscape(onClose, isOpen);

  useEffect(() => {
    if (isOpen) {
      setSelectedMonth(initialMonth);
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

  const isAllTime = selectedMonth === 'all';

  const monthDate = useMemo(() => {
    if (isAllTime) return new Date();
    const parsed = parse(selectedMonth, 'yyyy-MM', new Date());
    return isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [selectedMonth, isAllTime]);

  const monthDisplay = isAllTime ? 'Toàn bộ lịch sử' : format(monthDate, 'MM/yyyy');
  const prevMonthKey = format(subMonths(monthDate, 1), 'yyyy-MM');
  const prevMonthDisplay = format(subMonths(monthDate, 1), 'MM/yyyy');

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
    const monthTxs = (
      isAllTime
        ? [...transactions]
        : transactions.filter((t) => t.date.startsWith(selectedMonth))
    ).sort((a, b) => a.date.localeCompare(b.date));

    const prevTxs = isAllTime ? [] : transactions.filter((t) => t.date.startsWith(prevMonthKey));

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

    const current = calcTotals(monthTxs);
    const prev = calcTotals(prevTxs);
    const savingRate =
      current.income > 0 ? Math.max(0, Math.round((current.savings / current.income) * 100)) : 0;

    const expenseDeltaPct =
      prev.expense > 0 ? ((current.expense - prev.expense) / prev.expense) * 100 : null;
    const incomeDeltaPct =
      prev.income > 0 ? ((current.income - prev.income) / prev.income) * 100 : null;

    // Expense breakdown
    const expMap: Record<string, { amount: number; count: number }> = {};
    monthTxs.forEach((t) => {
      if (t.type === 'expense') {
        const key = t.categoryId || 'uncategorized';
        if (!expMap[key]) expMap[key] = { amount: 0, count: 0 };
        expMap[key].amount += t.amount;
        expMap[key].count += 1;
      } else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
        if (!expMap['transfer_fees']) expMap['transfer_fees'] = { amount: 0, count: 0 };
        expMap['transfer_fees'].amount += t.transferFee || 0;
        expMap['transfer_fees'].count += 1;
      }
    });
    const expenseBreakdown = Object.entries(expMap)
      .map(([id, val]) => ({
        id,
        name:
          id === 'transfer_fees'
            ? 'Phí chuyển khoản ngân hàng'
            : catMap.get(id)?.name || 'Chi khác / Chưa phân loại',
        amount: val.amount,
        count: val.count,
        percent: current.expense > 0 ? ((val.amount / current.expense) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.amount - a.amount);

    // Income breakdown
    const incMap: Record<string, { amount: number; count: number }> = {};
    monthTxs
      .filter((t) => t.type === 'income')
      .forEach((t) => {
        const key = t.categoryId || 'uncategorized';
        if (!incMap[key]) incMap[key] = { amount: 0, count: 0 };
        incMap[key].amount += t.amount;
        incMap[key].count += 1;
      });
    const incomeBreakdown = Object.entries(incMap)
      .map(([id, val]) => ({
        id,
        name: catMap.get(id)?.name || 'Thu nhập khác',
        amount: val.amount,
        count: val.count,
        percent: current.income > 0 ? ((val.amount / current.income) * 100).toFixed(1) : '0.0',
      }))
      .sort((a, b) => b.amount - a.amount);

    // Monthly budgets
    const monthBudgets = isAllTime
      ? []
      : budgets
          .filter((b) => b.month === selectedMonth)
          .map((b) => {
            const spent = monthTxs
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
          .sort((a, b) => b.percent - a.percent);

    // Monthly breakdown (only shown when printing all-time history)
    const monthlyRollupMap: Record<string, { income: number; expense: number; count: number }> = {};
    if (isAllTime) {
      monthTxs.forEach((t) => {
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
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, v]) => {
        const [y, mm] = month.split('-');
        return {
          month,
          display: `${mm}/${y}`,
          ...v,
          savings: v.income - v.expense,
        };
      });

    return {
      monthTxs,
      current,
      prev,
      savingRate,
      expenseDeltaPct,
      incomeDeltaPct,
      expenseBreakdown,
      incomeBreakdown,
      monthBudgets,
      monthlyRollup,
    };
  }, [transactions, budgets, selectedMonth, prevMonthKey, catMap, isAllTime]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  const handlePrevMonth = () => {
    if (isAllTime) {
      setSelectedMonth(availableMonths[0] || format(new Date(), 'yyyy-MM'));
    } else {
      setSelectedMonth(format(subMonths(monthDate, 1), 'yyyy-MM'));
    }
  };

  const handleNextMonth = () => {
    if (isAllTime) {
      setSelectedMonth(availableMonths[0] || format(new Date(), 'yyyy-MM'));
    } else {
      setSelectedMonth(format(addMonths(monthDate, 1), 'yyyy-MM'));
    }
  };

  return createPortal(
    <div
      className="print-portal-root fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 backdrop-blur-xs p-0 sm:p-6 flex flex-col items-center animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Floating Control Toolbar (Hidden during Print / PDF Export) */}
      <div className="no-print sticky top-0 z-20 w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 sm:rounded-2xl shadow-lg px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Tháng trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-transparent px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer"
            >
              <option value="all">Toàn bộ lịch sử</option>
              {!isAllTime && !availableMonths.includes(selectedMonth) && (
                <option value={selectedMonth}>Tháng {monthDisplay}</option>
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
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              title="Tháng sau"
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
            <span>Kèm số dư ví</span>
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

        <div className="flex items-center gap-2">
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
                exportMonthlyReportToExcel({
                  monthKey: selectedMonth,
                  monthDisplay,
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

      {/* A4 Printable Sheet */}
      <div className="print-sheet print-paper w-full max-w-4xl rounded-none sm:rounded-2xl shadow-2xl border border-slate-200 p-6 sm:p-10 space-y-6 mb-8">
        {/* Document Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b-2 border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <TrendingUp className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight print-text-dark">
                {isAllTime
                  ? 'BÁO CÁO TÀI CHÍNH TỔNG HỢP (TOÀN BỘ LỊCH SỬ)'
                  : `BÁO CÁO TÀI CHÍNH THÁNG ${monthDisplay}`}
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
              <strong className="print-text-dark">{reportData.monthTxs.length} bút toán</strong>
            </div>
          </div>
        </div>

        {/* Section 1: 4 Summary KPI Cards */}
        <div className="print-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="print-card p-3.5 rounded-xl border border-slate-200">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tổng thu nhập
            </div>
            <div className="text-base sm:text-lg font-black text-emerald-700 mt-1">
              +{fmtMoney(reportData.current.income)}
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {isAllTime
                ? 'Tổng thu nhập tất cả các kỳ'
                : reportData.incomeDeltaPct !== null
                ? `${reportData.incomeDeltaPct >= 0 ? '+' : ''}${reportData.incomeDeltaPct.toFixed(1)}% so với T${prevMonthDisplay}`
                : `Kỳ trước: ${fmtMoney(reportData.prev.income)}`}
            </div>
          </div>

          <div className="print-card p-3.5 rounded-xl border border-slate-200">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tổng chi tiêu
            </div>
            <div className="text-base sm:text-lg font-black text-rose-700 mt-1">
              -{fmtMoney(reportData.current.expense)}
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {isAllTime
                ? 'Đã bao gồm phí chuyển khoản'
                : reportData.expenseDeltaPct !== null
                ? `${reportData.expenseDeltaPct >= 0 ? '+' : ''}${reportData.expenseDeltaPct.toFixed(1)}% so với T${prevMonthDisplay}`
                : 'Đã bao gồm phí chuyển khoản'}
            </div>
          </div>

          <div className="print-card p-3.5 rounded-xl border border-slate-200">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Chênh lệch tích lũy
            </div>
            <div
              className={`text-base sm:text-lg font-black mt-1 ${
                reportData.current.savings >= 0 ? 'text-blue-700' : 'text-rose-700'
              }`}
            >
              {fmtMoney(reportData.current.savings, true)}
            </div>
            <div className="text-3xs print-text-soft mt-1">Thu nhập trừ chi tiêu</div>
          </div>

          <div className="print-card p-3.5 rounded-xl border border-slate-200">
            <div className="text-2xs font-bold uppercase tracking-wider print-text-soft">
              Tỷ lệ tiết kiệm
            </div>
            <div className="text-base sm:text-lg font-black print-text-dark mt-1">
              {reportData.savingRate}%
            </div>
            <div className="text-3xs print-text-soft mt-1">
              {reportData.savingRate >= 20 ? 'Đạt chuẩn (>= 20%)' : 'Mục tiêu khuyến nghị: 20%'}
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
              <table className="w-full text-xs border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-2 px-2.5 text-left border">Danh mục</th>
                    <th className="py-2 px-2 text-center border w-14">Lượt</th>
                    <th className="py-2 px-2.5 text-right border">Số tiền</th>
                    <th className="py-2 px-2 text-right border w-14">%</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.expenseBreakdown.map((item) => (
                    <tr key={item.id}>
                      <td className="py-1.5 px-2.5 border font-medium print-text-dark">
                        {item.name}
                      </td>
                      <td className="py-1.5 px-2 border text-center print-text-muted">
                        {item.count}
                      </td>
                      <td className="py-1.5 px-2.5 border text-right font-bold text-rose-700">
                        {fmtMoney(item.amount)}
                      </td>
                      <td className="py-1.5 px-2 border text-right print-text-muted">
                        {item.percent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Không có khoản chi tiêu nào trong tháng {monthDisplay}.
              </p>
            )}
          </div>

          {/* Income Breakdown */}
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              II. Cơ cấu Nguồn thu nhập
            </h2>
            {reportData.incomeBreakdown.length > 0 ? (
              <table className="w-full text-xs border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-2 px-2.5 text-left border">Nguồn thu</th>
                    <th className="py-2 px-2 text-center border w-14">Lượt</th>
                    <th className="py-2 px-2.5 text-right border">Số tiền</th>
                    <th className="py-2 px-2 text-right border w-14">%</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.incomeBreakdown.map((item) => (
                    <tr key={item.id}>
                      <td className="py-1.5 px-2.5 border font-medium print-text-dark">
                        {item.name}
                      </td>
                      <td className="py-1.5 px-2 border text-center print-text-muted">
                        {item.count}
                      </td>
                      <td className="py-1.5 px-2.5 border text-right font-bold text-emerald-700">
                        {fmtMoney(item.amount)}
                      </td>
                      <td className="py-1.5 px-2 border text-right print-text-muted">
                        {item.percent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Không có khoản thu nhập nào trong tháng {monthDisplay}.
              </p>
            )}
          </div>
        </div>

        {/* Section 3: Budgets if configured for that month */}
        {reportData.monthBudgets.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              III. Đối chiếu Ngân sách Tháng {monthDisplay}
            </h2>
            <table className="w-full text-xs border-collapse border border-slate-200">
              <thead>
                <tr>
                  <th className="py-2 px-2.5 text-left border">Danh mục</th>
                  <th className="py-2 px-2.5 text-right border">Hạn mức</th>
                  <th className="py-2 px-2.5 text-right border">Đã chi</th>
                  <th className="py-2 px-2.5 text-right border">Còn lại / Vượt</th>
                  <th className="py-2 px-2.5 text-center border">Tiến độ</th>
                </tr>
              </thead>
              <tbody>
                {reportData.monthBudgets.map((b) => (
                  <tr key={b.id}>
                    <td className="py-1.5 px-2.5 border font-medium print-text-dark">{b.name}</td>
                    <td className="py-1.5 px-2.5 border text-right print-text-muted">
                      {fmtMoney(b.limit)}
                    </td>
                    <td className="py-1.5 px-2.5 border text-right font-bold print-text-dark">
                      {fmtMoney(b.spent)}
                    </td>
                    <td
                      className={`py-1.5 px-2.5 border text-right font-bold ${
                        b.isOver ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {b.isOver
                        ? `Vượt ${fmtMoney(Math.abs(b.remaining))}`
                        : fmtMoney(b.remaining)}
                    </td>
                    <td className="py-1.5 px-2.5 border text-center font-bold">
                      {b.percent}% {b.isOver ? '(Vượt)' : '(Đạt)'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Section 3b: Multi-month summary when printing all-time history */}
        {isAllTime && reportData.monthlyRollup.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              III. Tổng hợp Thu - Chi theo Từng tháng
            </h2>
            <table className="w-full text-xs border-collapse border border-slate-200">
              <thead>
                <tr>
                  <th className="py-2 px-2.5 text-left border">Tháng</th>
                  <th className="py-2 px-2 text-center border w-20">Giao dịch</th>
                  <th className="py-2 px-2.5 text-right border">Tổng thu</th>
                  <th className="py-2 px-2.5 text-right border">Tổng chi</th>
                  <th className="py-2 px-2.5 text-right border">Tiết kiệm ròng</th>
                </tr>
              </thead>
              <tbody>
                {reportData.monthlyRollup.map((m) => (
                  <tr key={m.month}>
                    <td className="py-1.5 px-2.5 border font-bold print-text-dark">Tháng {m.display}</td>
                    <td className="py-1.5 px-2 border text-center print-text-muted">{m.count}</td>
                    <td className="py-1.5 px-2.5 border text-right font-bold text-emerald-700">
                      +{fmtMoney(m.income)}
                    </td>
                    <td className="py-1.5 px-2.5 border text-right font-bold text-rose-700">
                      -{fmtMoney(m.expense)}
                    </td>
                    <td
                      className={`py-1.5 px-2.5 border text-right font-bold ${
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
        )}

        {/* Section 4: Account Balances Snapshot */}
        {includeAccounts && accounts.length > 0 && (
          <div className="print-avoid-break space-y-2">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h2 className="text-xs font-black uppercase tracking-wider print-text-dark">
                {reportData.monthBudgets.length > 0 || (isAllTime && reportData.monthlyRollup.length > 0)
                  ? 'IV'
                  : 'III'}
                . Số dư Ví & Tài sản ròng hiện tại
              </h2>
              <span className="text-xs font-bold text-blue-700">
                Tài sản ròng thực tế: {fmtMoney(totalTrueNetWorth)}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {accounts.map((a) => (
                <div
                  key={a.id}
                  className="print-card px-3 py-2 rounded-lg border border-slate-200 flex items-center justify-between text-xs"
                >
                  <span className="font-semibold print-text-dark truncate pr-2">{a.name}</span>
                  <span className="font-bold print-text-dark shrink-0">{fmtMoney(a.balance)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Section 5: Detailed Monthly Transactions */}
        {includeTransactions && (
          <div className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider print-text-dark border-b border-slate-200 pb-1.5">
              Chi tiết Bảng kê Giao dịch {isAllTime ? '(Toàn bộ lịch sử)' : `Tháng ${monthDisplay}`} ({reportData.monthTxs.length} giao dịch)
            </h2>
            {reportData.monthTxs.length > 0 ? (
              <table className="w-full text-[11px] border-collapse border border-slate-200">
                <thead>
                  <tr>
                    <th className="py-1.5 px-2 text-center border w-10">STT</th>
                    <th className="py-1.5 px-2 text-left border w-22">Ngày</th>
                    <th className="py-1.5 px-2 text-left border">Danh mục</th>
                    <th className="py-1.5 px-2 text-left border">Tài khoản</th>
                    <th className="py-1.5 px-2 text-left border">Ghi chú</th>
                    <th className="py-1.5 px-2 text-right border w-28">Số tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.monthTxs.map((t, idx) => {
                    const catName =
                      t.type === 'transfer'
                        ? 'Chuyển khoản'
                        : catMap.get(t.categoryId || '')?.name || 'Khác';
                    const accName = accMap.get(t.accountId)?.name || '-';
                    return (
                      <tr key={t.id}>
                        <td className="py-1.5 px-2 border text-center print-text-soft">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2 border print-text-muted">
                          {formatDateVN(t.date)}
                        </td>
                        <td className="py-1.5 px-2 border font-medium print-text-dark">
                          {catName}
                        </td>
                        <td className="py-1.5 px-2 border print-text-muted">{accName}</td>
                        <td className="py-1.5 px-2 border print-text-muted">
                          {t.note || '-'}
                        </td>
                        <td
                          className={`py-1.5 px-2 border text-right font-bold ${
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
            ) : (
              <p className="text-xs print-text-soft italic py-3">
                Chưa có giao dịch phát sinh nào trong tháng {monthDisplay}.
              </p>
            )}
          </div>
        )}

        {/* Footer signature note */}
        <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-3xs print-text-soft">
          <span>Báo cáo được tổng hợp tự động từ hệ thống MoneyFlow</span>
          <span>Kỳ dữ liệu: {isAllTime ? 'Toàn bộ lịch sử' : `Tháng ${monthDisplay}`}</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
