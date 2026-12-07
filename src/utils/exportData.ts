import * as XLSX from 'xlsx';
import { Transaction, Account, Category, Budget, SavingsGoal, DebtItem } from '../types';
import { formatDateVN } from './formatters';
import { buildWalletCashflowSummary, resolveReportCategory } from './transactionHelpers';

export function exportTransactionsToExcel(
  transactions: Transaction[],
  categories: Category[],
  accounts: Account[],
  fileName = 'MoneyFlow_Giao_Dich.xlsx'
) {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));

  const data = transactions.map((t, idx) => {
    let typeLabel = 'Chi tiêu';
    if (t.type === 'income') typeLabel = 'Thu nhập';
    if (t.type === 'transfer') typeLabel = 'Chuyển khoản';

    return {
      STT: idx + 1,
      'Ngày giao dịch': formatDateVN(t.date),
      'Loại giao dịch': typeLabel,
      'Số tiền (VNĐ)': t.amount,
      'Danh mục': t.categoryId ? catMap.get(t.categoryId) || 'Khác' : 'Chuyển khoản',
      'Tài khoản nguồn': accMap.get(t.accountId) || t.accountId,
      'Tài khoản đích': t.toAccountId ? accMap.get(t.toAccountId) || t.toAccountId : '-',
      'Phương thức': t.paymentMethod,
      'Ghi chú': t.note || '',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'GiaoDich');
  XLSX.writeFile(workbook, fileName);
}

export function exportDebtsToExcel(
  debts: DebtItem[],
  accounts: Account[],
  fileName = 'MoneyFlow_So_No.xlsx'
) {
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));

  // Sheet 1: Danh sách các khoản nợ
  const debtRows = debts.map((d, idx) => {
    const remaining = Math.max(0, d.totalAmount - d.paidAmount);
    let statusLabel = 'Đang nợ';
    if (d.status === 'paid' || remaining === 0) statusLabel = 'Đã thanh toán xong';
    else if (d.status === 'overdue') statusLabel = 'Quá hạn';
    else if (d.paidAmount > 0) statusLabel = 'Đã trả một phần';

    return {
      STT: idx + 1,
      'Phân loại': d.type === 'lend' ? 'Người khác nợ tôi (Cho vay)' : 'Tôi nợ người khác (Đi vay)',
      'Họ tên đối tác': d.personName,
      'Số điện thoại': d.phoneNumber || '-',
      'Tổng tiền nợ (VNĐ)': d.totalAmount,
      'Đã trả (VNĐ)': d.paidAmount,
      'Còn nợ lại (VNĐ)': remaining,
      'Ngày bắt đầu': formatDateVN(d.startDate),
      'Hạn chót trả nợ': d.dueDate ? formatDateVN(d.dueDate) : 'Không có hạn (Tin tưởng)',
      'Trạng thái': statusLabel,
      'Tài khoản giải ngân': d.accountId ? accMap.get(d.accountId) || d.accountId : '-',
      'Ghi chú cam kết': d.note || '',
    };
  });

  // Sheet 2: Chi tiết các đợt trả nợ
  const paymentRows: any[] = [];
  let pIdx = 1;
  debts.forEach((d) => {
    (d.payments || []).forEach((p) => {
      paymentRows.push({
        STT: pIdx++,
        'Đối tác': d.personName,
        'Hình thức': d.type === 'lend' ? 'Thu hồi nợ' : 'Hoàn trả nợ',
        'Số tiền thanh toán (VNĐ)': p.amount,
        'Ngày thanh toán': formatDateVN(p.date),
        'Tài khoản ví': p.accountId ? accMap.get(p.accountId) || p.accountId : '-',
        'Ghi chú đợt trả': p.note || '',
      });
    });
  });

  const workbook = XLSX.utils.book_new();
  const wsDebts = XLSX.utils.json_to_sheet(debtRows);
  XLSX.utils.book_append_sheet(workbook, wsDebts, 'DanhSachNo');

  if (paymentRows.length > 0) {
    const wsPayments = XLSX.utils.json_to_sheet(paymentRows);
    XLSX.utils.book_append_sheet(workbook, wsPayments, 'LichSuTraNo');
  }

  XLSX.writeFile(workbook, fileName);
}

export function exportComprehensiveReportToExcel(
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
  budgets: Budget[],
  goals: SavingsGoal[],
  debts: DebtItem[] = [],
  fileName = 'MoneyFlow_Bao_Cao_Tai_Chinh.xlsx'
) {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));
  const workbook = XLSX.utils.book_new();

  // 1. Sheet Tổng quan tài sản
  const accountData = accounts.map((a, i) => ({
    STT: i + 1,
    'Tên tài khoản': a.name,
    'Loại': a.type,
    'Số dư hiện tại (VNĐ)': a.balance,
    'Ngân hàng / Đơn vị': a.bankName || '-',
  }));
  const wsAccounts = XLSX.utils.json_to_sheet(accountData);
  XLSX.utils.book_append_sheet(workbook, wsAccounts, 'TaiKhoan');

  // 2. Sheet Giao dịch
  const txData = transactions.map((t, i) => ({
    STT: i + 1,
    'Ngày': formatDateVN(t.date),
    'Loại': t.type === 'income' ? 'Thu nhập' : t.type === 'expense' ? 'Chi tiêu' : 'Chuyển khoản',
    'Số tiền (VNĐ)': t.amount,
    'Danh mục': t.categoryId ? catMap.get(t.categoryId) || 'Khác' : '-',
    'Tài khoản': accMap.get(t.accountId) || '',
    'Ghi chú': t.note || '',
  }));
  const wsTx = XLSX.utils.json_to_sheet(txData);
  XLSX.utils.book_append_sheet(workbook, wsTx, 'GiaoDich');

  // 3. Sheet Ngân sách
  const budgetData = budgets.map((b, i) => ({
    STT: i + 1,
    'Tháng': b.month,
    'Danh mục': catMap.get(b.categoryId) || b.categoryId,
    'Hạn mức (VNĐ)': b.amount,
  }));
  const wsBudgets = XLSX.utils.json_to_sheet(budgetData);
  XLSX.utils.book_append_sheet(workbook, wsBudgets, 'NganSach');

  // 4. Sheet Mục tiêu tiết kiệm
  const goalData = goals.map((g, i) => ({
    STT: i + 1,
    'Tên mục tiêu': g.name,
    'Mục tiêu (VNĐ)': g.targetAmount,
    'Đã tích lũy (VNĐ)': g.currentAmount,
    'Tỷ lệ hoàn thành': `${((g.currentAmount / (g.targetAmount || 1)) * 100).toFixed(1)}%`,
    'Thời hạn': formatDateVN(g.deadline),
    'Trạng thái': g.isCompleted ? 'Đã hoàn thành' : 'Đang thực hiện',
  }));
  const wsGoals = XLSX.utils.json_to_sheet(goalData);
  XLSX.utils.book_append_sheet(workbook, wsGoals, 'MucTieuTietKiem');

  // 5. Sheet Sổ nợ & Cho vay (nếu có)
  if (debts.length > 0) {
    const debtData = debts.map((d, i) => ({
      STT: i + 1,
      'Phân loại': d.type === 'lend' ? 'Người khác nợ tôi' : 'Tôi nợ người khác',
      'Đối tác': d.personName,
      'Số điện thoại': d.phoneNumber || '-',
      'Tổng tiền (VNĐ)': d.totalAmount,
      'Đã trả (VNĐ)': d.paidAmount,
      'Còn lại (VNĐ)': Math.max(0, d.totalAmount - d.paidAmount),
      'Hạn trả': d.dueDate ? formatDateVN(d.dueDate) : 'Không hạn',
      'Trạng thái': d.status === 'paid' ? 'Đã trả hết' : d.status === 'overdue' ? 'Quá hạn' : 'Đang nợ',
    }));
    const wsDebts = XLSX.utils.json_to_sheet(debtData);
    XLSX.utils.book_append_sheet(workbook, wsDebts, 'SoNo');
  }

  // 6. Sheet Tổng hợp theo từng tháng
  const monthlyAgg: Record<string, { income: number; expense: number; count: number }> = {};
  transactions.forEach((t) => {
    const monthKey = t.date.slice(0, 7);
    if (!monthlyAgg[monthKey]) {
      monthlyAgg[monthKey] = { income: 0, expense: 0, count: 0 };
    }
    monthlyAgg[monthKey].count += 1;
    if (t.type === 'income') monthlyAgg[monthKey].income += t.amount;
    else if (t.type === 'expense') monthlyAgg[monthKey].expense += t.amount;
    else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
      monthlyAgg[monthKey].expense += t.transferFee || 0;
    }
  });
  const monthlySummaryRows = Object.entries(monthlyAgg)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, v]) => {
      const savings = v.income - v.expense;
      const rate = v.income > 0 ? `${Math.max(0, Math.round((savings / v.income) * 100))}%` : '0%';
      const [y, m] = month.split('-');
      return {
        Tháng: `${m}/${y}`,
        'Số giao dịch': v.count,
        'Tổng thu (VNĐ)': v.income,
        'Tổng chi (VNĐ)': v.expense,
        'Tiết kiệm ròng (VNĐ)': savings,
        'Tỷ lệ tiết kiệm': rate,
      };
    });
  if (monthlySummaryRows.length > 0) {
    const wsMonthly = XLSX.utils.json_to_sheet(monthlySummaryRows);
    XLSX.utils.book_append_sheet(workbook, wsMonthly, 'TongHopTheoThang');
  }

  XLSX.writeFile(workbook, fileName);
}

export function exportPeriodReportToExcel(params: {
  periodKey: string; // 'YYYY-MM' | 'YYYY'
  periodDisplay: string; // 'Tháng 12/2026' | 'Năm 2026'
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  budgets: Budget[];
  totalTrueNetWorth: number;
}) {
  const { periodKey, periodDisplay, transactions, accounts, categories, budgets, totalTrueNetWorth } = params;
  const isYear = periodKey.length === 4;
  const catObjMap = new Map(categories.map((c) => [c.id, c]));
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));
  const periodTxs = transactions
    .filter((t) => t.date.startsWith(periodKey))
    .sort((a, b) => a.date.localeCompare(b.date));

  const income = periodTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const expense =
    periodTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0) +
    periodTxs
      .filter((t) => t.type === 'transfer' && (t.transferFee || 0) > 0)
      .reduce((s, t) => s + (t.transferFee || 0), 0);
  const savings = income - expense;
  const savingRate = income > 0 ? Math.max(0, Math.round((savings / income) * 100)) : 0;

  const workbook = XLSX.utils.book_new();

  // Sheet 1: Tổng quan kỳ báo cáo
  const overviewRows = [
    { 'Chỉ tiêu báo cáo': 'Kỳ báo cáo', 'Giá trị': periodDisplay },
    { 'Chỉ tiêu báo cáo': 'Ngày xuất báo cáo', 'Giá trị': new Date().toLocaleDateString('vi-VN') },
    { 'Chỉ tiêu báo cáo': 'Tổng số giao dịch trong kỳ', 'Giá trị': periodTxs.length },
    { 'Chỉ tiêu báo cáo': 'Tổng thu nhập (VNĐ)', 'Giá trị': income },
    { 'Chỉ tiêu báo cáo': 'Tổng chi tiêu (VNĐ)', 'Giá trị': expense },
    { 'Chỉ tiêu báo cáo': 'Tiết kiệm ròng (VNĐ)', 'Giá trị': savings },
    { 'Chỉ tiêu báo cáo': 'Tỷ lệ tiết kiệm (%)', 'Giá trị': `${savingRate}%` },
    { 'Chỉ tiêu báo cáo': 'Tài sản ròng hiện tại (VNĐ)', 'Giá trị': totalTrueNetWorth },
  ];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(overviewRows), 'TongQuan');

  // Sheet 2: Cơ cấu chi tiêu (tách riêng Sổ nợ & Phí chuyển khoản)
  const expByCat: Record<string, { name: string; amount: number; count: number }> = {};
  periodTxs.forEach((t) => {
    if (t.type === 'expense') {
      const resolved = resolveReportCategory(t, catObjMap);
      if (!expByCat[resolved.id]) expByCat[resolved.id] = { name: resolved.name, amount: 0, count: 0 };
      expByCat[resolved.id].amount += t.amount;
      expByCat[resolved.id].count += 1;
    } else if (t.type === 'transfer' && (t.transferFee || 0) > 0) {
      if (!expByCat['transfer_fees']) {
        expByCat['transfer_fees'] = { name: 'Phí chuyển khoản ngân hàng', amount: 0, count: 0 };
      }
      expByCat['transfer_fees'].amount += t.transferFee || 0;
      expByCat['transfer_fees'].count += 1;
    }
  });
  const expRows = Object.values(expByCat)
    .sort((a, b) => b.amount - a.amount)
    .map((val, idx) => ({
      STT: idx + 1,
      'Danh mục chi tiêu': val.name,
      'Số giao dịch': val.count,
      'Số tiền (VNĐ)': val.amount,
      'Tỷ trọng (%)': expense > 0 ? `${((val.amount / expense) * 100).toFixed(1)}%` : '0%',
    }));
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(expRows.length > 0 ? expRows : [{ 'Thông báo': 'Chưa có chi tiêu trong kỳ này' }]),
    'ChiTieuTheoDanhMuc'
  );

  // Sheet 3: Cơ cấu nguồn thu (tách riêng Sổ nợ)
  const incByCat: Record<string, { name: string; amount: number; count: number }> = {};
  periodTxs
    .filter((t) => t.type === 'income')
    .forEach((t) => {
      const resolved = resolveReportCategory(t, catObjMap);
      if (!incByCat[resolved.id]) incByCat[resolved.id] = { name: resolved.name, amount: 0, count: 0 };
      incByCat[resolved.id].amount += t.amount;
      incByCat[resolved.id].count += 1;
    });
  const incRows = Object.values(incByCat)
    .sort((a, b) => b.amount - a.amount)
    .map((val, idx) => ({
      STT: idx + 1,
      'Nguồn thu nhập': val.name,
      'Số giao dịch': val.count,
      'Số tiền (VNĐ)': val.amount,
      'Tỷ trọng (%)': income > 0 ? `${((val.amount / income) * 100).toFixed(1)}%` : '0%',
    }));
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(incRows.length > 0 ? incRows : [{ 'Thông báo': 'Chưa có thu nhập trong kỳ này' }]),
    'ThuNhapTheoDanhMuc'
  );

  // Sheet 4: Dòng tiền theo từng Ví / Tài khoản
  const walletRows = buildWalletCashflowSummary(accounts, periodTxs).map((w, idx) => ({
    STT: idx + 1,
    'Ví / Tài khoản': w.name,
    'Thu vào (VNĐ)': w.inflow,
    'Chi ra (VNĐ)': w.outflow,
    'Chuyển đến (VNĐ)': w.transferIn,
    'Chuyển đi (VNĐ)': w.transferOut,
    'Biến động ròng (VNĐ)': w.netChange,
    'Số dư hiện tại (VNĐ)': w.currentBalance,
  }));
  if (walletRows.length > 0) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(walletRows), 'DongTienTheoVi');
  }

  // Sheet 5: Tổng hợp 12 tháng nếu là báo cáo Năm
  if (isYear) {
    const monthRows = Array.from({ length: 12 }, (_, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      const mKey = `${periodKey}-${mm}`;
      const mTxs = periodTxs.filter((t) => t.date.startsWith(mKey));
      const mInc = mTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
      const mExp =
        mTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0) +
        mTxs
          .filter((t) => t.type === 'transfer' && (t.transferFee || 0) > 0)
          .reduce((s, t) => s + (t.transferFee || 0), 0);
      const mSav = mInc - mExp;
      return {
        Tháng: `${mm}/${periodKey}`,
        'Số giao dịch': mTxs.length,
        'Tổng thu (VNĐ)': mInc,
        'Tổng chi (VNĐ)': mExp,
        'Tiết kiệm ròng (VNĐ)': mSav,
        'Tỷ lệ tiết kiệm': mInc > 0 ? `${Math.max(0, Math.round((mSav / mInc) * 100))}%` : '0%',
      };
    });
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(monthRows), 'TongHop12Thang');
  }

  // Sheet 6: Ngân sách (khi là tháng cụ thể và có ngân sách)
  if (!isYear) {
    const monthBudgets = budgets.filter((b) => b.month === periodKey);
    if (monthBudgets.length > 0) {
      const budgetRows = monthBudgets.map((b, idx) => {
        const spent = periodTxs
          .filter((t) => t.type === 'expense' && t.categoryId === b.categoryId)
          .reduce((s, t) => s + t.amount, 0);
        const pct = b.amount > 0 ? Math.round((spent / b.amount) * 100) : 0;
        return {
          STT: idx + 1,
          'Danh mục': catObjMap.get(b.categoryId)?.name || b.categoryId,
          'Hạn mức (VNĐ)': b.amount,
          'Đã chi (VNĐ)': spent,
          'Còn lại / Vượt (VNĐ)': b.amount - spent,
          'Tiến độ': `${pct}%`,
          'Đánh giá': spent > b.amount ? 'Vượt ngân sách' : pct >= 80 ? 'Gần chạm hạn mức' : 'An toàn',
        };
      });
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(budgetRows), 'NganSachThang');
    }
  }

  // Sheet 7: Chi tiết giao dịch trong kỳ
  const txRows = periodTxs.map((t, idx) => {
    const resolved =
      t.type === 'transfer'
        ? { name: 'Chuyển khoản nội bộ' }
        : resolveReportCategory(t, catObjMap);
    return {
      STT: idx + 1,
      Ngày: formatDateVN(t.date),
      Loại: t.type === 'income' ? 'Thu nhập' : t.type === 'expense' ? 'Chi tiêu' : 'Chuyển khoản',
      'Số tiền (VNĐ)': t.amount,
      'Danh mục / Nguồn': resolved.name,
      'Tài khoản': accMap.get(t.accountId) || t.accountId,
      'Ghi chú': t.note || '',
    };
  });
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(txRows.length > 0 ? txRows : [{ 'Thông báo': 'Không có giao dịch nào trong kỳ này' }]),
    'ChiTietGiaoDich'
  );

  const safeFileSuffix = periodKey.replace('-', '_');
  const filePrefix = isYear ? 'MoneyFlow_Bao_Cao_Nam' : 'MoneyFlow_Bao_Cao_Thang';
  XLSX.writeFile(workbook, `${filePrefix}_${safeFileSuffix}.xlsx`);
}

export function exportMonthlyReportToExcel(params: {
  monthKey: string;
  monthDisplay: string;
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  budgets: Budget[];
  totalTrueNetWorth: number;
}) {
  return exportPeriodReportToExcel({
    periodKey: params.monthKey,
    periodDisplay: `Tháng ${params.monthDisplay}`,
    transactions: params.transactions,
    accounts: params.accounts,
    categories: params.categories,
    budgets: params.budgets,
    totalTrueNetWorth: params.totalTrueNetWorth,
  });
}

export function exportTransactionsToCSV(
  transactions: Transaction[],
  categories: Category[],
  accounts: Account[],
  fileName = 'MoneyFlow_Giao_Dich.csv'
) {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));

  const headers = ['STT', 'Ngay', 'Loai', 'So_Tien_VND', 'Danh_Muc', 'Tai_Khoan', 'Ghi_Chu'];
  const rows = transactions.map((t, idx) => {
    const typeLabel = t.type === 'income' ? 'Thu nhap' : t.type === 'expense' ? 'Chi tieu' : 'Chuyen khoan';
    const cat = t.categoryId ? catMap.get(t.categoryId) || 'Khac' : 'Chuyen khoan';
    const acc = accMap.get(t.accountId) || '';
    const note = (t.note || '').replace(/"/g, '""');
    return [
      idx + 1,
      formatDateVN(t.date),
      typeLabel,
      t.amount,
      `"${cat}"`,
      `"${acc}"`,
      `"${note}"`,
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportAdminSystemReportToExcel(
  users: Array<{
    id: string;
    email: string;
    fullName: string;
    createdAt: string;
    lastActive: string;
    txCount: number;
    accCount: number;
    budgetCount: number;
    savingsCount: number;
    debtCount: number;
    sizeKb: number;
    isAdmin: boolean;
  }>,
  summary: {
    totalUsers: number;
    adminCount: number;
    memberCount: number;
    totalTx: number;
    totalAcc: number;
    totalSizeKb: number;
    supabaseHost: string;
  },
  fileName = 'MoneyFlow_Bao_Cao_He_Thong.xlsx'
) {
  const workbook = XLSX.utils.book_new();

  // Sheet 1: Danh sách người dùng
  const usersData = users.map((u, idx) => ({
    STT: idx + 1,
    'Họ và Tên': u.fullName,
    Email: u.email,
    'Vai trò': u.isAdmin ? 'Quản trị viên' : 'Thành viên',
    'Số ví tài khoản': u.accCount,
    'Số giao dịch': u.txCount,
    'Số ngân sách': u.budgetCount,
    'Số mục tiêu': u.savingsCount,
    'Số khoản nợ': u.debtCount,
    'Dung lượng Cloud (KB)': Number(u.sizeKb.toFixed(2)),
    'Ngày khởi tạo': new Date(u.createdAt).toLocaleDateString('vi-VN'),
    'Hoạt động lần cuối': new Date(u.lastActive).toLocaleString('vi-VN'),
    'Mã Backup Cloud': u.id,
  }));
  const sheetUsers = XLSX.utils.json_to_sheet(usersData);
  XLSX.utils.book_append_sheet(workbook, sheetUsers, 'Nguoi_Dung');

  // Sheet 2: Tổng quan hệ thống
  const summaryData = [
    { 'Chỉ Số Hệ Thống': 'Tổng số người dùng đăng ký', 'Giá Trị': String(summary.totalUsers) },
    { 'Chỉ Số Hệ Thống': 'Số lượng Quản trị viên', 'Giá Trị': String(summary.adminCount) },
    { 'Chỉ Số Hệ Thống': 'Số lượng Thành viên thường', 'Giá Trị': String(summary.memberCount) },
    { 'Chỉ Số Hệ Thống': 'Tổng số giao dịch toàn hệ thống', 'Giá Trị': String(summary.totalTx) },
    { 'Chỉ Số Hệ Thống': 'Tổng số ví / tài khoản toàn hệ thống', 'Giá Trị': String(summary.totalAcc) },
    { 'Chỉ Số Hệ Thống': 'Tổng dung lượng CSDL sử dụng (KB)', 'Giá Trị': summary.totalSizeKb.toFixed(2) + ' KB' },
    { 'Chỉ Số Hệ Thống': 'Máy chủ Đám mây Supabase', 'Giá Trị': summary.supabaseHost },
    { 'Chỉ Số Hệ Thống': 'Thời điểm xuất báo cáo', 'Giá Trị': new Date().toLocaleString('vi-VN') },
  ];
  const sheetSummary = XLSX.utils.json_to_sheet(summaryData);
  XLSX.utils.book_append_sheet(workbook, sheetSummary, 'Tong_Quan');

  XLSX.writeFile(workbook, fileName);
}


