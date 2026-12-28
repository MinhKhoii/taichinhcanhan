import React, { useState, useMemo } from 'react';
import { useFinancial } from '../context/FinancialContext';
import {
  BarChart3,
  FileSpreadsheet,
  Download,
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  PieChart as PieIcon,
  Award,
  Filter,
  Wallet,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Layers,
  Printer,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { formatVND, formatCompactVND, formatDateVN } from '../utils/formatters';
import {
  exportComprehensiveReportToExcel,
  exportPeriodReportToExcel,
  exportTransactionsToCSV,
} from '../utils/exportData';
import {
  buildWalletCashflowSummary,
  resolveReportCategory,
} from '../utils/transactionHelpers';
import { DynamicIcon } from '../components/common/DynamicIcon';
import { format, parse, subMonths, addMonths } from 'date-fns';
import { MonthlyWrappedModal } from '../components/modals/MonthlyWrappedModal';
import { MonthlyReportPrintModal } from '../components/modals/MonthlyReportPrintModal';

type ReportTab = 'overview' | 'monthly_summary' | 'income' | 'categories' | 'month_comparison' | 'top_expenses';

export const ReportsPage: React.FC = () => {
  const {
    transactions,
    accounts,
    categories,
    budgets,
    savingsGoals,
    debts,
  } = useFinancial();

  const currentMonthStr = format(new Date(), 'yyyy-MM');
  const currentYearStr = String(new Date().getFullYear());
  const [activeReportTab, setActiveReportTab] = useState<ReportTab>('overview');
  const [monthlySortBy, setMonthlySortBy] = useState<'date' | 'expense'>('date');
  const [timeRangeMonths, setTimeRangeMonths] = useState<number>(6);
  const [periodMode, setPeriodMode] = useState<'month' | 'year' | 'all'>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [selectedYear, setSelectedYear] = useState<string>(currentYearStr);
  const [isWrappedOpen, setIsWrappedOpen] = useState(false);
  const [printTargetMonth, setPrintTargetMonth] = useState<string | null>(null);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  // All available months from transactions + budgets + current month (descending)
  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonthStr]);
    transactions.forEach((t) => {
      if (t.date && t.date.length >= 7) set.add(t.date.slice(0, 7));
    });
    budgets.forEach((b) => {
      if (b.month && b.month.length >= 7) set.add(b.month.slice(0, 7));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, budgets, currentMonthStr]);

  // All available years from transactions + budgets + current year (descending)
  const availableYears = useMemo(() => {
    const set = new Set<string>([currentYearStr]);
    transactions.forEach((t) => {
      if (t.date && t.date.length >= 4) set.add(t.date.slice(0, 4));
    });
    budgets.forEach((b) => {
      if (b.month && b.month.length >= 4) set.add(b.month.slice(0, 4));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, budgets, currentYearStr]);

  const selectedMonthDate = useMemo(() => {
    const parsed = parse(selectedMonth, 'yyyy-MM', new Date());
    return isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [selectedMonth]);

  const selectedMonthDisplay = format(selectedMonthDate, 'MM/yyyy');
  const periodLabel =
    periodMode === 'month'
      ? `Tháng ${selectedMonthDisplay}`
      : periodMode === 'year'
      ? `Năm ${selectedYear}`
      : 'Toàn bộ lịch sử';
  const periodShortLabel =
    periodMode === 'month'
      ? `T${selectedMonthDisplay}`
      : periodMode === 'year'
      ? `Năm ${selectedYear}`
      : 'Tất cả';

  // Filtered transactions for selected period
  const filteredTransactions = useMemo(() => {
    if (periodMode === 'month') {
      return transactions.filter((t) => t.date.startsWith(selectedMonth));
    }
    if (periodMode === 'year') {
      return transactions.filter((t) => t.date.startsWith(selectedYear));
    }
    return transactions;
  }, [transactions, periodMode, selectedMonth, selectedYear]);

  // 1. Total Financial Health Metrics
  const totalWalletBalances = useMemo(
    () => accounts.reduce((sum, a) => sum + a.balance, 0),
    [accounts]
  );
  const totalLendRemaining = useMemo(
    () => (debts || []).filter((d) => d.type === 'lend').reduce((s, d) => s + Math.max(0, d.totalAmount - d.paidAmount), 0),
    [debts]
  );
  const totalBorrowRemaining = useMemo(
    () => (debts || []).filter((d) => d.type === 'borrow').reduce((s, d) => s + Math.max(0, d.totalAmount - d.paidAmount), 0),
    [debts]
  );
  const totalTrueNetWorth = totalWalletBalances + totalLendRemaining - totalBorrowRemaining;

  const totalIncomeAll = useMemo(
    () => filteredTransactions.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
    [filteredTransactions]
  );
  const totalExpenseAll = useMemo(
    () =>
      filteredTransactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0) +
      filteredTransactions.filter((t) => t.type === 'transfer' && (t.transferFee || 0) > 0).reduce((s, t) => s + (t.transferFee || 0), 0),
    [filteredTransactions]
  );
  const totalSavingsAll = totalIncomeAll - totalExpenseAll;
  const overallSavingsRate = totalIncomeAll > 0 ? Math.max(0, Math.round((totalSavingsAll / totalIncomeAll) * 100)) : 0;

  // 2. Monthly Comparison Data (12 months of selectedYear in year mode, or 6/12 months ending at anchor)
  const monthlyComparisonData = useMemo(() => {
    const monthsMap: Record<string, { month: string; display: string; income: number; expense: number; savings: number }> = {};

    if (periodMode === 'year') {
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, '0');
        const key = `${selectedYear}-${mm}`;
        monthsMap[key] = {
          month: key,
          display: `T${mm}/${selectedYear.slice(-2)}`,
          income: 0,
          expense: 0,
          savings: 0,
        };
      }
    } else {
      const anchorDate = periodMode === 'month' ? selectedMonthDate : new Date();

      for (let i = timeRangeMonths - 1; i >= 0; i--) {
        const d = subMonths(anchorDate, i);
        const key = format(d, 'yyyy-MM');
        monthsMap[key] = {
          month: key,
          display: `Tháng ${format(d, 'MM/yy')}`,
          income: 0,
          expense: 0,
          savings: 0,
        };
      }
    }

    transactions.forEach((t) => {
      const key = t.date.slice(0, 7);
      if (monthsMap[key]) {
        if (t.type === 'income') {
          monthsMap[key].income += t.amount;
        } else if (t.type === 'expense') {
          monthsMap[key].expense += t.amount;
        } else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
          monthsMap[key].expense += t.transferFee || 0;
        }
      }
    });

    Object.values(monthsMap).forEach((m) => {
      m.savings = m.income - m.expense;
    });

    return Object.values(monthsMap);
  }, [transactions, timeRangeMonths, periodMode, selectedMonthDate, selectedYear]);

  // 3. Month-over-Month Comparison with growth rates
  const momComparisonList = useMemo(() => {
    const list = [...monthlyComparisonData].reverse();
    return list.map((m, idx) => {
      const prev = list[idx + 1];
      const expenseChange = prev && prev.expense > 0 ? ((m.expense - prev.expense) / prev.expense) * 100 : null;
      const incomeChange = prev && prev.income > 0 ? ((m.income - prev.income) / prev.income) * 100 : null;
      return {
        ...m,
        expenseChange,
        incomeChange,
      };
    });
  }, [monthlyComparisonData]);

  // 3b. Monthly Summary (Tháng • Tổng nhận • Tổng chi • Tổng tài sản cuối tháng)
  const monthlyThreeColSummary = useMemo(() => {
    const map: Record<
      string,
      { month: string; display: string; income: number; expense: number; walletBalance: number; netWorth: number }
    > = {};
    const accountIds = new Set(accounts.map((a) => a.id));

    if (periodMode === 'year') {
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, '0');
        const key = `${selectedYear}-${mm}`;
        map[key] = {
          month: key,
          display: `Tháng ${mm}/${selectedYear}`,
          income: 0,
          expense: 0,
          walletBalance: 0,
          netWorth: 0,
        };
      }
    }

    transactions.forEach((t) => {
      if (!t.date || t.date.length < 7) return;
      const key = t.date.slice(0, 7);
      if (periodMode === 'year' && !key.startsWith(selectedYear)) return;
      if (!map[key]) {
        const [y, mm] = key.split('-');
        map[key] = {
          month: key,
          display: `Tháng ${mm}/${y}`,
          income: 0,
          expense: 0,
          walletBalance: 0,
          netWorth: 0,
        };
      }
      if (t.type === 'income') {
        map[key].income += t.amount;
      } else if (t.type === 'expense') {
        map[key].expense += t.amount;
      } else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
        map[key].expense += t.transferFee || 0;
      }
    });

    const rows = Object.values(map).map((row) => {
      // Tổng số dư các ví tại thời điểm cuối tháng row.month = Số dư ví hiện tại - Biến động ròng sau tháng row.month
      let netAfterMonth = 0;
      transactions.forEach((t) => {
        if (!t.date || t.date.length < 7) return;
        const txMonth = t.date.slice(0, 7);
        if (txMonth <= row.month) return;

        if (t.type === 'income' && accountIds.has(t.accountId)) {
          netAfterMonth += t.amount;
        } else if (t.type === 'expense' && accountIds.has(t.accountId)) {
          netAfterMonth -= t.amount;
        } else if (t.type === 'transfer') {
          if (accountIds.has(t.accountId)) {
            netAfterMonth -= t.amount + (t.transferFee || 0);
          }
          if (t.toAccountId && accountIds.has(t.toAccountId)) {
            netAfterMonth += t.amount;
          }
        }
      });

      const walletBalance = Math.round((totalWalletBalances - netAfterMonth) * 100) / 100;

      // Tính sổ nợ còn lại cuối tháng row.month để ra Tài sản ròng thực tế của tháng đó
      let lendAtMonth = 0;
      let borrowAtMonth = 0;
      (debts || []).forEach((d) => {
        const startMonth = d.startDate && d.startDate.length >= 7 ? d.startDate.slice(0, 7) : '';
        if (startMonth && startMonth > row.month) return;
        const paidAfter = (d.payments || [])
          .filter((p) => p.date && p.date.length >= 7 && p.date.slice(0, 7) > row.month)
          .reduce((s, p) => s + p.amount, 0);
        const paidAtMonth = Math.max(0, d.paidAmount - paidAfter);
        const remainingAtMonth = Math.max(0, d.totalAmount - paidAtMonth);
        if (d.type === 'lend') lendAtMonth += remainingAtMonth;
        else borrowAtMonth += remainingAtMonth;
      });

      const netWorth = Math.round((walletBalance + lendAtMonth - borrowAtMonth) * 100) / 100;

      return {
        ...row,
        walletBalance,
        netWorth,
      };
    });

    const maxExpense = rows.reduce((max, r) => (r.expense > max ? r.expense : max), 0);
    const topMonth = maxExpense > 0 ? rows.find((r) => r.expense === maxExpense) || null : null;

    const sorted = [...rows].sort((a, b) =>
      monthlySortBy === 'expense'
        ? b.expense - a.expense || b.month.localeCompare(a.month)
        : b.month.localeCompare(a.month)
    );

    return { rows: sorted, maxExpense, topMonth };
  }, [transactions, accounts, debts, totalWalletBalances, periodMode, selectedYear, monthlySortBy]);

  // 4. Category Expenses Breakdown (separating Debt & Transfer fees)
  const categoryExpenses = useMemo(() => {
    const expenseMap: Record<string, { id: string; name: string; color: string; icon: string; amount: number }> = {};
    filteredTransactions
      .filter((t) => t.type === 'expense')
      .forEach((t) => {
        const resolved = resolveReportCategory(t, catMap);
        if (!expenseMap[resolved.id]) {
          expenseMap[resolved.id] = {
            id: resolved.id,
            name: resolved.name,
            color: resolved.color,
            icon: resolved.icon,
            amount: 0,
          };
        }
        expenseMap[resolved.id].amount += t.amount;
      });

    // Count transfer fees
    const totalTransferFees = filteredTransactions
      .filter((t) => t.type === 'transfer' && (t.transferFee || 0) > 0)
      .reduce((sum, t) => sum + (t.transferFee || 0), 0);
    if (totalTransferFees > 0) {
      expenseMap['transfer_fees'] = {
        id: 'transfer_fees',
        name: 'Phí chuyển khoản ngân hàng',
        color: '#F59E0B',
        icon: 'Zap',
        amount: totalTransferFees,
      };
    }

    return Object.values(expenseMap)
      .map((item) => ({
        ...item,
        percent: totalExpenseAll > 0 ? ((item.amount / totalExpenseAll) * 100).toFixed(1) : '0',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [filteredTransactions, catMap, totalExpenseAll]);

  // 5. Category Income Breakdown (separating Debt)
  const categoryIncomes = useMemo(() => {
    const map: Record<string, { id: string; name: string; color: string; icon: string; amount: number }> = {};
    filteredTransactions
      .filter((t) => t.type === 'income')
      .forEach((t) => {
        const resolved = resolveReportCategory(t, catMap);
        if (!map[resolved.id]) {
          map[resolved.id] = {
            id: resolved.id,
            name: resolved.name,
            color: resolved.color,
            icon: resolved.icon,
            amount: 0,
          };
        }
        map[resolved.id].amount += t.amount;
      });

    return Object.values(map)
      .map((item) => ({
        ...item,
        percent: totalIncomeAll > 0 ? ((item.amount / totalIncomeAll) * 100).toFixed(1) : '0',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [filteredTransactions, catMap, totalIncomeAll]);

  // 5b. Wallet Cashflow Summary for selected period
  const walletCashflow = useMemo(
    () => buildWalletCashflowSummary(accounts, filteredTransactions),
    [accounts, filteredTransactions]
  );

  // 6. Top 10 Largest Expenses (theo kỳ đang xem)
  const top10Expenses = useMemo(() => {
    return filteredTransactions
      .filter((t) => t.type === 'expense')
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);
  }, [filteredTransactions]);

  // 7. Budget Alerts in Target Month
  const budgetTargetMonth = periodMode === 'month' ? selectedMonth : currentMonthStr;
  const budgetTargetDisplay = periodMode === 'month' ? selectedMonthDisplay : format(new Date(), 'MM/yyyy');
  const budgetAlerts = useMemo(() => {
    const curMonthTx = transactions.filter(
      (t) => t.type === 'expense' && t.date.startsWith(budgetTargetMonth)
    );

    return budgets
      .filter((b) => b.month === budgetTargetMonth)
      .map((b) => {
        const cat = catMap.get(b.categoryId);
        const spent = curMonthTx
          .filter((t) => t.categoryId === b.categoryId)
          .reduce((sum, t) => sum + t.amount, 0);
        const percent = b.amount > 0 ? Math.round((spent / b.amount) * 100) : 0;
        const remaining = b.amount - spent;
        const isOver = spent > b.amount;
        const isWarning = !isOver && percent >= (b.alertThreshold || 0.8) * 100;

        return {
          ...b,
          catName: cat?.name || 'Danh mục',
          catColor: cat?.color || '#64748B',
          catIcon: cat?.icon || 'Tag',
          spent,
          percent,
          remaining,
          isOver,
          isWarning,
        };
      })
      .sort((a, b) => b.percent - a.percent);
  }, [budgets, transactions, catMap, budgetTargetMonth]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header & Export Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
            Báo cáo & Phân tích tài chính
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Phân tích dòng tiền, xu hướng thu chi và tổng hợp báo cáo định kỳ
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {/* Button Xem Wrapped */}
          <button
            type="button"
            onClick={() => setIsWrappedOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 text-slate-900 rounded-xl text-xs font-bold transition-all shadow-xs whitespace-nowrap cursor-pointer"
            title={`Xem báo cáo tổng kết Tháng ${selectedMonthDisplay} phong cách Wrapped`}
          >
            <span>🎁</span>
            <span>Wrapped</span>
          </button>

          {/* Nút Xem & In / Lưu PDF */}
          <button
            type="button"
            onClick={() =>
              setPrintTargetMonth(
                periodMode === 'all'
                  ? 'all'
                  : periodMode === 'year'
                  ? `year:${selectedYear}`
                  : selectedMonth
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 rounded-xl shadow-md shadow-blue-500/20 transition-all whitespace-nowrap cursor-pointer"
            title="Mở bản tổng hợp A4 để in hoặc lưu PDF theo kỳ đang chọn"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>In / Lưu PDF</span>
          </button>

          <button
            onClick={() => {
              if (periodMode === 'month') {
                exportPeriodReportToExcel({
                  periodKey: selectedMonth,
                  periodDisplay: `Tháng ${selectedMonthDisplay}`,
                  transactions,
                  accounts,
                  categories,
                  budgets,
                  totalTrueNetWorth,
                });
              } else if (periodMode === 'year') {
                exportPeriodReportToExcel({
                  periodKey: selectedYear,
                  periodDisplay: `Năm ${selectedYear}`,
                  transactions,
                  accounts,
                  categories,
                  budgets,
                  totalTrueNetWorth,
                });
              } else {
                exportComprehensiveReportToExcel(
                  transactions,
                  accounts,
                  categories,
                  budgets,
                  savingsGoals,
                  debts
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 rounded-xl shadow-md shadow-emerald-500/20 transition-all whitespace-nowrap cursor-pointer"
            title={
              periodMode === 'month'
                ? `Xuất file Excel tháng ${selectedMonthDisplay}`
                : periodMode === 'year'
                ? `Xuất file Excel năm ${selectedYear}`
                : 'Xuất toàn bộ lịch sử ra Excel'
            }
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Xuất Excel</span>
          </button>

          <button
            onClick={() =>
              exportTransactionsToCSV(
                filteredTransactions,
                categories,
                accounts,
                periodMode === 'month'
                  ? `MoneyFlow_Giao_Dich_${selectedMonth.replace('-', '_')}.csv`
                  : periodMode === 'year'
                  ? `MoneyFlow_Giao_Dich_Nam_${selectedYear}.csv`
                  : 'MoneyFlow_Giao_Dich.csv'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4 text-blue-600 shrink-0" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Period Selector Bar (Theo tháng cụ thể hoặc Toàn bộ lịch sử) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>Kỳ xem báo cáo:</span>
          </span>

          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => setPeriodMode('month')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                periodMode === 'month'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Theo từng tháng
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('year')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                periodMode === 'year'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Theo năm
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('all')}
              className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                periodMode === 'all'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Toàn bộ lịch sử
            </button>
          </div>

          {periodMode === 'month' && (
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSelectedMonth(format(subMonths(selectedMonthDate, 1), 'yyyy-MM'))}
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
                {!availableMonths.includes(selectedMonth) && (
                  <option value={selectedMonth}>Tháng {selectedMonthDisplay}</option>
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
                onClick={() => setSelectedMonth(format(addMonths(selectedMonthDate, 1), 'yyyy-MM'))}
                className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="Tháng sau"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {periodMode === 'year' && (
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSelectedYear(String(Number(selectedYear) - 1))}
                className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="Năm trước"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="bg-transparent px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden cursor-pointer"
              >
                {!availableYears.includes(selectedYear) && (
                  <option value={selectedYear}>Năm {selectedYear}</option>
                )}
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    Năm {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSelectedYear(String(Number(selectedYear) + 1))}
                className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                title="Năm sau"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="text-2xs text-slate-500 dark:text-slate-400 font-medium">
          Đang tổng hợp <strong>{filteredTransactions.length}</strong> giao dịch ({periodLabel})
        </div>
      </div>

      {/* 5 Financial Health Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {/* Card 1: Tổng tài sản ròng thực tế */}
        <div className="bg-gradient-to-tr from-blue-700 to-indigo-600 text-white rounded-3xl p-4.5 shadow-md shadow-blue-500/15 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-3xs font-bold uppercase tracking-wider text-blue-100">
              Tài sản ròng thực tế
            </span>
            <Wallet className="w-4 h-4 text-blue-200" />
          </div>
          <div className="mt-2.5">
            <h3 className="text-xl font-black tracking-tight">
              {formatVND(totalTrueNetWorth)}
            </h3>
            <p className="text-3xs text-blue-200 mt-0.5">
              (Ví + Cho vay) - Tiền đi vay
            </p>
          </div>
        </div>

        {/* Card 2: Thu nhập */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-4.5 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <span className="text-3xs font-semibold uppercase tracking-wider text-slate-500">
            Tổng thu nhập ({periodShortLabel})
          </span>
          <div className="mt-2.5">
            <h3 className="text-lg font-black text-emerald-600 tracking-tight">
              +{formatVND(totalIncomeAll)}
            </h3>
            <p className="text-3xs text-slate-400 mt-0.5">{periodLabel}</p>
          </div>
        </div>

        {/* Card 3: Chi tiêu */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-4.5 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <span className="text-3xs font-semibold uppercase tracking-wider text-slate-500">
            Tổng chi tiêu ({periodShortLabel})
          </span>
          <div className="mt-2.5">
            <h3 className="text-lg font-black text-rose-600 tracking-tight">
              -{formatVND(totalExpenseAll)}
            </h3>
            <p className="text-3xs text-slate-400 mt-0.5">Đã gồm phí ngân hàng</p>
          </div>
        </div>

        {/* Card 4: Tích lũy ròng */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-4.5 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <span className="text-3xs font-semibold uppercase tracking-wider text-slate-500">
            Tích lũy ròng (Thu - Chi)
          </span>
          <div className="mt-2.5">
            <h3 className={`text-lg font-black tracking-tight ${totalSavingsAll >= 0 ? 'text-slate-900 dark:text-slate-100' : 'text-rose-600'}`}>
              {formatVND(totalSavingsAll, true)}
            </h3>
            <p className="text-3xs text-slate-400 mt-0.5">Chênh lệch thu chi</p>
          </div>
        </div>

        {/* Card 5: Tỷ lệ tiết kiệm */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-4.5 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <span className="text-3xs font-semibold uppercase tracking-wider text-slate-500">
            Tỷ lệ tiết kiệm
          </span>
          <div className="mt-2.5">
            <div className="flex items-center space-x-2">
              <h3
                className={`text-lg font-black tracking-tight ${
                  totalSavingsAll < 0 ? 'text-rose-600' : 'text-blue-600'
                }`}
              >
                {overallSavingsRate}%
              </h3>
              <span
                className={`text-3xs px-2 py-0.5 rounded-full font-bold ${
                  overallSavingsRate >= 20
                    ? 'bg-emerald-100 text-emerald-700'
                    : totalSavingsAll < 0
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {overallSavingsRate >= 20 ? 'Chuẩn' : totalSavingsAll < 0 ? 'Chi > Thu' : 'Cần tăng'}
              </span>
            </div>
            <p className="text-3xs text-slate-400 mt-0.5">
              {totalSavingsAll < 0 ? 'Chưa có thặng dư trong kỳ' : 'Chuẩn tài chính: ≥ 20%'}
            </p>
          </div>
        </div>
      </div>

      {/* Sub-tab Navigation */}
      <div className="flex items-center space-x-1.5 border-b border-slate-200 dark:border-slate-800 pb-2 overflow-x-auto scrollbar-none">
        <button
          onClick={() => setActiveReportTab('overview')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'overview'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>Dòng tiền & Xu hướng</span>
        </button>

        <button
          onClick={() => setActiveReportTab('monthly_summary')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'monthly_summary'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Tổng hợp từng tháng</span>
        </button>

        <button
          onClick={() => setActiveReportTab('income')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'income'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Cơ cấu Nguồn thu</span>
        </button>

        <button
          onClick={() => setActiveReportTab('categories')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'categories'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <PieIcon className="w-4 h-4" />
          <span>Cơ cấu Chi tiêu</span>
        </button>

        <button
          onClick={() => setActiveReportTab('month_comparison')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'month_comparison'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Đối chiếu các tháng & Ngân sách</span>
          {budgetAlerts.some((b) => b.isOver || b.isWarning) && (
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
          )}
        </button>

        <button
          onClick={() => setActiveReportTab('top_expenses')}
          className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
            activeReportTab === 'top_expenses'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Award className="w-4 h-4" />
          <span>Top 10 khoản chi lớn</span>
        </button>
      </div>

      {/* ==================== TAB 1: DÒNG TIỀN & XU HƯỚNG ==================== */}
      {activeReportTab === 'overview' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                  Biểu đồ so sánh Thu nhập - Chi tiêu (
                  {periodMode === 'year'
                    ? `12 tháng năm ${selectedYear}`
                    : `${timeRangeMonths} tháng gần nhất`}
                  )
                </h3>
                <p className="text-xs text-slate-400">
                  Quan sát xu hướng tương quan thu chi để kiểm soát mức độ tích lũy hàng tháng
                </p>
              </div>

              {periodMode !== 'year' && (
                <div className="flex items-center space-x-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold shrink-0">
                  <button
                    type="button"
                    onClick={() => setTimeRangeMonths(6)}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      timeRangeMonths === 6
                        ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    6 tháng
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeRangeMonths(12)}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      timeRangeMonths === 12
                        ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                    }`}
                  >
                    12 tháng
                  </button>
                </div>
              )}
            </div>

            <div className="h-80 w-full pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyComparisonData} margin={{ top: 20, right: 30, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                  <XAxis dataKey="display" tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickFormatter={(val) => formatCompactVND(val)}
                  />
                  <Tooltip
                    formatter={(val: any) => [formatVND(Number(val)), '']}
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderRadius: '12px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                  />
                  <Legend />
                  <Bar dataKey="income" name="Thu nhập" fill="#10B981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="expense" name="Chi tiêu" fill="#EF4444" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Net Savings Trend Chart */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
              Xu hướng tiết kiệm ròng theo từng tháng
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Dòng tiền thặng dư thực tế (Thu - Chi) chứng minh sức khỏe tăng trưởng tài chính
            </p>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthlyComparisonData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                  <XAxis dataKey="display" tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickFormatter={(val) => formatCompactVND(val)}
                  />
                  <Tooltip
                    formatter={(val: any) => [formatVND(Number(val)), 'Tiết kiệm ròng']}
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderRadius: '12px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="savings"
                    name="Dòng tiền tích lũy"
                    stroke="#2563EB"
                    strokeWidth={3}
                    dot={{ r: 5, fill: '#2563EB' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Wallet Cashflow Summary */}
          {walletCashflow.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800 mb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                    Dòng tiền theo từng Ví / Tài khoản ({periodLabel})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Theo dõi luồng tiền thu vào, chi ra, chuyển nội bộ và số dư hiện tại của từng ví
                  </p>
                </div>
                <span className="text-xs font-bold text-blue-600 dark:text-blue-400">
                  Tài sản ròng thực tế: {formatVND(totalTrueNetWorth)}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-100 dark:border-slate-700">
                    <tr>
                      <th className="py-2.5 px-3">Ví / Tài khoản</th>
                      <th className="py-2.5 px-3 text-right">Thu vào</th>
                      <th className="py-2.5 px-3 text-right">Chi ra</th>
                      <th className="py-2.5 px-3 text-right">Chuyển ròng</th>
                      <th className="py-2.5 px-3 text-right">Biến động kỳ</th>
                      <th className="py-2.5 px-3 text-right">Số dư hiện tại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {walletCashflow.map((w) => {
                      const netTransfer = w.transferIn - w.transferOut;
                      return (
                        <tr key={w.accountId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                          <td className="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">
                            {w.name}
                          </td>
                          <td className="py-2.5 px-3 text-right text-emerald-600 font-semibold">
                            +{formatVND(w.inflow)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-rose-600 font-semibold">
                            -{formatVND(w.outflow)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 font-medium">
                            {netTransfer !== 0 ? formatVND(netTransfer, true) : '-'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold ${
                              w.netChange >= 0 ? 'text-blue-600' : 'text-rose-600'
                            }`}
                          >
                            {formatVND(w.netChange, true)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-black text-slate-900 dark:text-slate-100">
                            {formatVND(w.currentBalance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1B: TỔNG HỢP TỪNG THÁNG (3 Ô GỌN GÀNG) ==================== */}
      {activeReportTab === 'monthly_summary' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                Tổng hợp Thu - Chi & Tổng tài sản theo từng tháng
              </h3>
              <p className="text-xs text-slate-400">
                Tháng • Tổng nhận • Tổng chi tiêu • Tổng tài sản cuối tháng — nhìn nhanh tháng nào tiêu nhiều nhất
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {monthlyThreeColSummary.topMonth && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs font-bold text-rose-700 dark:text-rose-300">
                  <span>🔥 Chi cao nhất:</span>
                  <span>{monthlyThreeColSummary.topMonth.display}</span>
                  <span>(-{formatVND(monthlyThreeColSummary.topMonth.expense)})</span>
                </span>
              )}

              <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setMonthlySortBy('date')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    monthlySortBy === 'date'
                      ? 'bg-white dark:bg-slate-700 text-blue-600 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Mới nhất
                </button>
                <button
                  type="button"
                  onClick={() => setMonthlySortBy('expense')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    monthlySortBy === 'expense'
                      ? 'bg-white dark:bg-slate-700 text-rose-600 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Chi nhiều nhất
                </button>
              </div>
            </div>
          </div>

          {monthlyThreeColSummary.rows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-3 px-3 sm:px-4">Tháng</th>
                    <th className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">Tổng nhận</th>
                    <th className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">Tổng chi tiêu</th>
                    <th className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">Tổng tài sản</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {monthlyThreeColSummary.rows.map((m) => {
                    const isTopSpend =
                      monthlyThreeColSummary.maxExpense > 0 &&
                      m.expense === monthlyThreeColSummary.maxExpense;
                    const barPct =
                      monthlyThreeColSummary.maxExpense > 0
                        ? Math.round((m.expense / monthlyThreeColSummary.maxExpense) * 100)
                        : 0;
                    return (
                      <tr
                        key={m.month}
                        onClick={() => {
                          setPeriodMode('month');
                          setSelectedMonth(m.month);
                          setActiveReportTab('categories');
                        }}
                        title="Bấm để xem chi tiết danh mục tháng này"
                        className={`cursor-pointer transition-colors ${
                          isTopSpend
                            ? 'bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100/70'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="py-3 px-3 sm:px-4 align-middle">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                              {m.display}
                            </span>
                            {isTopSpend && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-3xs font-black bg-rose-600 text-white whitespace-nowrap">
                                🔥 Tiêu nhiều nhất
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-right font-bold text-emerald-600 whitespace-nowrap align-middle">
                          +{formatVND(m.income)}
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-right align-middle">
                          <div className="inline-flex flex-col items-end w-full max-w-[180px] ml-auto">
                            <span
                              className={`font-black whitespace-nowrap ${
                                isTopSpend ? 'text-rose-700 dark:text-rose-400' : 'text-rose-600'
                              }`}
                            >
                              -{formatVND(m.expense)}
                            </span>
                            {monthlyThreeColSummary.maxExpense > 0 && (
                              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mt-1">
                                <div
                                  className={`h-full rounded-full ${
                                    isTopSpend ? 'bg-rose-600' : 'bg-rose-400'
                                  }`}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-right whitespace-nowrap align-middle">
                          <span className="font-extrabold text-blue-700 dark:text-blue-400 block">
                            {formatVND(m.netWorth)}
                          </span>
                          {m.netWorth !== m.walletBalance && (
                            <span className="text-3xs text-slate-400 font-medium block">
                              Ví: {formatVND(m.walletBalance)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-400">
              Chưa có dữ liệu giao dịch để tổng hợp theo tháng.
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CƠ CẤU NGUỒN THU ==================== */}
      {activeReportTab === 'income' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">Biểu đồ nguồn thu</h3>
              <p className="text-xs text-slate-400">Tỷ trọng các nguồn tiền về</p>
            </div>

            <div className="h-64 w-full relative flex items-center justify-center my-4">
              {categoryIncomes.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryIncomes}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={85}
                      paddingAngle={3}
                      dataKey="amount"
                    >
                      {categoryIncomes.map((entry) => (
                        <Cell key={entry.id} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any) => [formatVND(Number(val)), 'Thu nhập']}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderRadius: '12px',
                        color: '#fff',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="text-xs text-slate-400">Chưa có dữ liệu thu nhập</div>
              )}
              <div className="absolute text-center pointer-events-none">
                <span className="text-3xs text-slate-400 block">Tổng thu</span>
                <span className="text-xs font-bold text-emerald-600">
                  {formatCompactVND(totalIncomeAll)}
                </span>
              </div>
            </div>

            <div className="text-3xs text-slate-400 text-center">
              Dựa trên các khoản thu trong kỳ: {periodLabel}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
              Chi tiết các nguồn thu nhập ({periodLabel})
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Phân loại danh mục đóng góp lớn nhất vào dòng tiền của bạn
            </p>

            {categoryIncomes.length > 0 ? (
              <div className="space-y-3">
                {categoryIncomes.map((c, idx) => (
                  <div key={c.id} className="space-y-1.5 p-3 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2">
                        <span className="font-bold text-slate-400 w-4 text-center">
                          #{idx + 1}
                        </span>
                        <div
                          className="w-6 h-6 rounded-lg flex items-center justify-center text-white"
                          style={{ backgroundColor: c.color }}
                        >
                          <DynamicIcon name={c.icon} className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-bold text-slate-800 dark:text-slate-200">{c.name}</span>
                      </div>

                      <div className="flex items-center space-x-3">
                        <span className="font-extrabold text-emerald-600">
                          +{formatVND(c.amount)}
                        </span>
                        <span className="text-2xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                          {c.percent}%
                        </span>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${c.percent}%`,
                          backgroundColor: c.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-400">
                Chưa có khoản thu nhập nào trong {periodLabel}.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: CƠ CẤU CHI TIÊU ==================== */}
      {activeReportTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">Biểu đồ cơ cấu</h3>
              <p className="text-xs text-slate-400">Tỷ trọng các nhóm chi phí</p>
            </div>

            <div className="h-64 w-full relative flex items-center justify-center my-4">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryExpenses}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={85}
                    paddingAngle={3}
                    dataKey="amount"
                  >
                    {categoryExpenses.map((entry) => (
                      <Cell key={entry.id} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: any) => [formatVND(Number(val)), 'Chi phí']}
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderRadius: '12px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute text-center pointer-events-none">
                <span className="text-3xs text-slate-400 block">Tổng chi</span>
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  {formatCompactVND(totalExpenseAll)}
                </span>
              </div>
            </div>

            <div className="text-3xs text-slate-400 text-center">
              Đã bao gồm chi tiêu danh mục và các phí chuyển khoản phát sinh
            </div>
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
              Bảng chi tiết chi tiêu theo danh mục ({periodLabel})
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Xếp hạng từ danh mục tốn nhiều ngân sách nhất đến thấp nhất
            </p>

            {categoryExpenses.length > 0 ? (
              <div className="space-y-3">
                {categoryExpenses.map((c, idx) => (
                  <div key={c.id} className="space-y-1.5 p-3 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2">
                        <span className="font-bold text-slate-400 w-4 text-center">
                          #{idx + 1}
                        </span>
                        <div
                          className="w-6 h-6 rounded-lg flex items-center justify-center text-white"
                          style={{ backgroundColor: c.color }}
                        >
                          <DynamicIcon name={c.icon} className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-bold text-slate-800 dark:text-slate-200">{c.name}</span>
                      </div>

                      <div className="flex items-center space-x-3">
                        <span className="font-extrabold text-slate-900 dark:text-slate-100">
                          {formatVND(c.amount)}
                        </span>
                        <span className="text-2xs font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                          {c.percent}%
                        </span>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${c.percent}%`,
                          backgroundColor: c.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-400">
                Chưa có khoản chi tiêu nào trong {periodLabel}.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 4: ĐỐI CHIẾU CÁC THÁNG & CẢNH BÁO NGÂN SÁCH ==================== */}
      {activeReportTab === 'month_comparison' && (
        <div className="space-y-6">
          {/* Cảnh báo ngân sách tháng hiện tại */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                  <span>Theo dõi & Cảnh báo hạn mức ngân sách ({budgetTargetDisplay})</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Cảnh báo sớm các nhóm chi tiêu vượt ngưỡng 80% hoặc đã vượt 100% định mức tháng
                </p>
              </div>
            </div>

            {budgetAlerts.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {budgetAlerts.map((b) => (
                  <div
                    key={b.id}
                    className={`p-4 rounded-2xl border transition-all ${
                      b.isOver
                        ? 'bg-rose-50/60 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
                        : b.isWarning
                        ? 'bg-amber-50/60 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60'
                        : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-700/80'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center space-x-2">
                        <div
                          className="w-7 h-7 rounded-xl flex items-center justify-center text-white text-xs"
                          style={{ backgroundColor: b.catColor }}
                        >
                          <DynamicIcon name={b.catIcon} className="w-4 h-4" />
                        </div>
                        <span className="font-bold text-xs text-slate-800 dark:text-slate-100">{b.catName}</span>
                      </div>
                      <span
                        className={`text-2xs font-extrabold px-2 py-0.5 rounded-full ${
                          b.isOver
                            ? 'bg-rose-100 text-rose-700'
                            : b.isWarning
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {b.isOver ? '⚠️ VƯỢT NGÂN SÁCH' : b.isWarning ? '⚡ GẦN ĐẠT HẠN MỨC' : '✓ AN TOÀN'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs mb-1.5 font-medium">
                      <span className="text-slate-500">
                        Đã chi: <strong>{formatVND(b.spent)}</strong>
                      </span>
                      <span className="text-slate-500">
                        Hạn mức: <strong>{formatVND(b.amount)}</strong>
                      </span>
                    </div>

                    <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          b.isOver ? 'bg-rose-600' : b.isWarning ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, b.percent)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-3xs text-slate-400 mt-1.5">
                      <span>Đạt {b.percent}%</span>
                      <span>
                        {b.isOver
                          ? `Vượt quá ${formatVND(Math.abs(b.remaining))}`
                          : `Còn lại ${formatVND(b.remaining)}`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-6 text-xs text-slate-400">
                Chưa có ngân sách nào được thiết lập cho tháng này. Bạn có thể vào tab "Ngân sách" để cài đặt.
              </div>
            )}
          </div>

          {/* Bảng so sánh từng tháng chi tiết */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
              Bảng đối chiếu tăng giảm thu chi theo tháng
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Theo dõi tốc độ biến động chi tiêu và tích lũy so với tháng liền kề
            </p>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-100 dark:border-slate-700">
                  <tr>
                    <th className="py-3 px-3">Thời gian</th>
                    <th className="py-3 px-3 text-right">Tổng thu</th>
                    <th className="py-3 px-3 text-right">Tổng chi</th>
                    <th className="py-3 px-3 text-right">Tiết kiệm ròng</th>
                    <th className="py-3 px-3 text-center">Biến động chi tiêu</th>
                    <th className="py-3 px-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {momComparisonList.map((m) => (
                    <tr key={m.month} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-3 font-bold text-slate-800 dark:text-slate-200">
                        {m.display}
                      </td>
                      <td className="py-3 px-3 text-right text-emerald-600 font-semibold">
                        +{formatVND(m.income)}
                      </td>
                      <td className="py-3 px-3 text-right text-rose-600 font-semibold">
                        -{formatVND(m.expense)}
                      </td>
                      <td className={`py-3 px-3 text-right font-extrabold ${m.savings >= 0 ? 'text-blue-600' : 'text-rose-600'}`}>
                        {formatVND(m.savings, true)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {m.expenseChange !== null ? (
                          <span
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-3xs font-bold ${
                              m.expenseChange > 0
                                ? 'bg-rose-100 text-rose-700'
                                : m.expenseChange < 0
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {m.expenseChange > 0 ? (
                              <ArrowUpRight className="w-3 h-3" />
                            ) : m.expenseChange < 0 ? (
                              <ArrowDownRight className="w-3 h-3" />
                            ) : null}
                            {m.expenseChange > 0 ? `+${m.expenseChange.toFixed(1)}%` : `${m.expenseChange.toFixed(1)}%`}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-3xs">-</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPeriodMode('month');
                              setSelectedMonth(m.month);
                              setActiveReportTab('categories');
                            }}
                            className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 text-slate-700 dark:text-slate-300 hover:text-blue-600 text-3xs font-semibold cursor-pointer"
                          >
                            Xem chi tiết
                          </button>
                          <button
                            type="button"
                            onClick={() => setPrintTargetMonth(m.month)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-600 dark:text-blue-300 text-3xs font-bold cursor-pointer"
                            title={`Mở bản in báo cáo ${m.display}`}
                          >
                            <Printer className="w-3 h-3" />
                            <span>In / PDF</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 5: TOP 10 KHOẢN CHI LỚN NHẤT ==================== */}
      {activeReportTab === 'top_expenses' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800 mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                Top 10 khoản chi lớn nhất ({periodLabel})
              </h3>
              <p className="text-xs text-slate-400">
                Các khoản chi tiêu trọng yếu có ảnh hưởng lớn nhất tới dòng tiền
              </p>
            </div>
            <Award className="w-6 h-6 text-amber-500" />
          </div>

          {top10Expenses.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {top10Expenses.map((t, idx) => {
                const resolvedCat = resolveReportCategory(t, catMap);
                const acc = accMap.get(t.accountId);
                return (
                  <div
                    key={t.id}
                    className="py-3.5 flex items-center justify-between hover:bg-slate-50/80 dark:hover:bg-slate-800/80 px-3 rounded-2xl transition-colors"
                  >
                    <div className="flex items-center space-x-3.5">
                      <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-extrabold text-xs flex items-center justify-center flex-shrink-0">
                        {idx + 1}
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                          {t.note || resolvedCat.name || 'Chi tiêu lớn'}
                        </h4>
                        <p className="text-2xs text-slate-400">
                          {formatDateVN(t.date)} • {resolvedCat.name} • {acc?.name || '-'}
                        </p>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="text-sm sm:text-base font-black text-rose-600">
                        -{formatVND(t.amount)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-400">
              Chưa có khoản chi tiêu nào trong {periodLabel}.
            </div>
          )}
        </div>
      )}

      <MonthlyWrappedModal
        isOpen={isWrappedOpen}
        onClose={() => setIsWrappedOpen(false)}
        selectedMonth={selectedMonth}
      />

      <MonthlyReportPrintModal
        isOpen={printTargetMonth !== null}
        onClose={() => setPrintTargetMonth(null)}
        initialMonth={printTargetMonth || selectedMonth}
        availableMonths={availableMonths}
        availableYears={availableYears}
      />
    </div>
  );
};
