import {
  getRadjaProfile,
  listEmployees,
  editEmployee,
  approveEmployee,
  resetEmployeePin,
  permanentlyDeleteEmployee,
} from '../../shared/radja-access.js';

const groups = [
  ['cutting', 'CUTTING'],
  ['primary', 'SEWING'],
  ['secondary', 'QC'],
  ['packing', 'PACKING'],
];
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function field(label, value, options) {
  const wrap = el('label');
  wrap.style.cssText = 'display:grid;gap:5px;font-size:11px;font-weight:800;color:#d5e5f3';
  wrap.append(el('span', label));
  const input = options ? el('select') : el('input');
  input.style.cssText =
    'min-height:40px;width:100%;box-sizing:border-box;border:1px solid #54758e;border-radius:9px;padding:8px 10px;background:#102b45;color:#fff;font:600 13px inherit';
  if (options) {
    for (const [value, title] of options) {
      const option = el('option', title);
      option.value = value;
      input.append(option);
    }
  } else {
    input.value = value || '';
    input.maxLength = 120;
    input.autocomplete = 'off';
  }
  if (options) input.value = value || '';
  wrap.append(input);
  return { wrap, input };
}

function pinField(label) {
  const wrap = el('label');
  wrap.style.cssText = 'display:grid;gap:5px;font-size:11px;font-weight:800;color:#d5e5f3';
  wrap.append(el('span', label));
  const input = el('input');
  input.type = 'password';
  input.inputMode = 'numeric';
  input.pattern = '[0-9]{6}';
  input.maxLength = 6;
  input.autocomplete = 'new-password';
  input.placeholder = '6 digit angka';
  input.style.cssText =
    'min-height:40px;width:100%;box-sizing:border-box;border:1px solid #54758e;border-radius:9px;padding:8px 10px;background:#102b45;color:#fff;font:600 13px inherit;letter-spacing:.18em';
  wrap.append(input);
  return { wrap, input };
}

function mount() {
  const profile = getRadjaProfile();
  const settingsBody = document.querySelector('#settingPage .page-body');
  if (
    profile?.role !== 'owner' ||
    !settingsBody ||
    document.getElementById('radjaEmployeeApprovals')
  )
    return;

  const panel = el('section');
  panel.id = 'radjaEmployeeApprovals';
  panel.style.cssText =
    'margin:16px 0;padding:16px;border:1px solid rgba(104,230,163,.35);border-radius:16px;background:linear-gradient(145deg,#102e48,#0b2138);color:#f8fbff';
  const heading = el('div');
  heading.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px';
  const title = el('strong', 'Pendaftaran Pegawai');
  title.style.cssText = 'font-size:14px;letter-spacing:.03em';
  const reload = el('button', 'Muat ulang');
  reload.type = 'button';
  reload.style.cssText =
    'border:1px solid #68e6a3;border-radius:9px;padding:8px 11px;background:#173f4a;color:#baf5d5;font-weight:800;cursor:pointer';
  heading.append(title, reload);
  const status = el('div', 'Tekan “Muat ulang” untuk melihat pendaftar.');
  status.setAttribute('role', 'status');
  status.style.cssText = 'margin:8px 0;color:#c0d2e2;font-size:11px';
  const list = el('div');
  list.style.cssText = 'display:grid;gap:10px';
  panel.append(heading, status, list);
  settingsBody.append(panel);

  const load = async () => {
    reload.disabled = true;
    status.textContent = 'Memuat pendaftaran…';
    list.replaceChildren();
    try {
      const employees = (await listEmployees()).filter((item) => item.role === 'employee');
      if (!employees.length) {
        status.textContent = 'Belum ada pendaftaran pegawai.';
        return;
      }
      // Akun yang sudah aktif bisa berasal dari approval lama sebelum master
      // pegawai otomatis dibuat. Panggil approval secara idempoten agar
      // backend memastikan profil aktif selalu tersinkron ke payroll_master.
      const activeEmployees = employees.filter((employee) => employee.status === 'active');
      await Promise.allSettled(activeEmployees.map((employee) => approveEmployee(employee.id)));
      const statusGroups = [
        {
          key: 'pending',
          title: 'BELUM DISETUJUI · PERLU TINDAKAN',
          color: '#ffe2a3',
          border: '#9b742e',
          background: 'rgba(77,55,20,.25)',
        },
        {
          key: 'active',
          title: 'SUDAH DISETUJUI',
          description: 'Akun pegawai sudah aktif.',
          color: '#baf5d5',
          border: '#347859',
          background: 'rgba(23,77,57,.2)',
        },
        {
          key: 'rejected',
          title: 'DITOLAK',
          description: 'Pendaftaran pegawai ditolak.',
          color: '#ffd0d0',
          border: '#8a4148',
          background: 'rgba(99,45,50,.2)',
        },
      ];
      const counts = Object.fromEntries(
        statusGroups.map((group) => [
          group.key,
          employees.filter((employee) => employee.status === group.key).length,
        ]),
      );
      status.textContent = `Belum disetujui: ${counts.pending} · Sudah disetujui: ${counts.active} · Ditolak: ${counts.rejected} · Total: ${employees.length}`;
      const groupLists = new Map();
      for (const group of statusGroups) {
        const section = el('details');
        section.open = group.key === 'pending';
        section.style.cssText = `padding:12px;border:1px solid ${group.border};border-radius:12px;background:${group.background}`;
        const groupHeading = el('summary');
        groupHeading.style.cssText =
          'display:flex;align-items:center;gap:10px;cursor:pointer;list-style:none;padding:2px 0;font-size:11px';
        const groupTitle = el('strong', group.title);
        groupTitle.style.cssText = `font-size:11px;letter-spacing:.04em;color:${group.color}`;
        const groupCount = el('span', String(counts[group.key]));
        groupCount.style.cssText = `min-width:24px;margin-left:auto;padding:4px 8px;border-radius:999px;background:${group.border};color:#fff;text-align:center;font-size:11px;font-weight:900`;
        const chevron = el('span', section.open ? '▾' : '▸');
        chevron.style.cssText = `color:${group.color};font-size:15px;font-weight:900`;
        section.addEventListener('toggle', () => {
          chevron.textContent = section.open ? '▾' : '▸';
        });
        groupHeading.append(groupTitle, groupCount, chevron);
        const cards = el('div');
        cards.style.cssText = 'display:grid;gap:8px';
        if (!counts[group.key]) {
          const empty = el('div', 'Tidak ada akun pada status ini.');
          empty.style.cssText = 'padding:8px 0;color:#9db2c5;font-size:10px';
          cards.append(empty);
        }
        if (group.description) {
          const groupDescription = el('p', group.description);
          groupDescription.style.cssText =
            'margin:8px 0 10px;color:#c0d2e2;font-size:10px;line-height:1.5';
          section.append(groupHeading, groupDescription, cards);
        } else {
          section.append(groupHeading, cards);
        }
        list.append(section);
        groupLists.set(group.key, cards);
      }
      for (const employee of employees) {
        const card = el('article');
        card.style.cssText = `padding:12px;border:1px solid ${employee.status === 'pending' ? '#8b6a30' : employee.status === 'active' ? '#2d694d' : '#743940'};border-radius:12px;background:${employee.status === 'pending' ? 'rgba(30,25,15,.48)' : employee.status === 'active' ? 'rgba(5,30,24,.42)' : 'rgba(35,15,19,.42)'}`;
        const top = el('div');
        top.style.cssText =
          'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px';
        const name = el('strong', employee.name || 'Tanpa nama');
        name.style.cssText = 'font-size:12px';
        const badge = el(
          'span',
          employee.status === 'pending'
            ? 'BELUM DISETUJUI'
            : employee.status === 'active'
              ? 'SUDAH DISETUJUI'
              : 'DITOLAK',
        );
        badge.style.cssText = `font-size:9px;font-weight:900;letter-spacing:.07em;padding:5px 8px;border-radius:999px;color:${employee.status === 'pending' ? '#ffe2a3' : employee.status === 'active' ? '#baf5d5' : '#ffd0d0'};background:${employee.status === 'pending' ? '#664a1a' : employee.status === 'active' ? '#174d39' : '#632d32'}`;
        top.append(name, badge);
        const fields = el('div');
        fields.style.cssText =
          'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px';
        const n = field('NAMA', employee.name);
        const b = field('BAGIAN', employee.bagian);
        const g = field('KELOMPOK FORM', employee.kelompok_form, groups);
        fields.append(n.wrap, b.wrap, g.wrap);
        const actions = el('div');
        actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px';
        const save = el('button', 'Simpan perubahan');
        save.type = 'button';
        save.style.cssText =
          'border:1px solid #6b88a2;border-radius:9px;padding:9px 11px;background:#183551;color:#fff;font-weight:800;cursor:pointer';
        const isActive = employee.status === 'active';
        const canApprove = employee.status !== 'rejected';
        const approve = el(
          'button',
          isActive ? '' : canApprove ? 'OK · Setujui' : 'Tidak tersedia',
        );
        approve.type = 'button';
        approve.disabled = !canApprove;
        if (isActive) {
          const syncIcon = el('i');
          syncIcon.className = 'fa-solid fa-arrows-rotate';
          syncIcon.setAttribute('aria-hidden', 'true');
          approve.append(syncIcon);
          approve.setAttribute('aria-label', 'Sinkronkan master pegawai');
          approve.title = 'Sinkronkan master pegawai';
        }
        approve.style.cssText =
          isActive
            ? 'width:40px;height:40px;border:0;border-radius:9px;padding:0;background:#45d58b;color:#082416;font-size:15px;font-weight:900;cursor:pointer'
            : canApprove
              ? 'border:0;border-radius:9px;padding:9px 13px;background:#45d58b;color:#082416;font-weight:900;cursor:pointer'
              : 'border:0;border-radius:9px;padding:9px 13px;background:#536579;color:#c5d1dc;font-weight:900;cursor:not-allowed;opacity:.75';
        const resetToggle = el('button', 'Reset PIN');
        resetToggle.type = 'button';
        resetToggle.setAttribute('aria-expanded', 'false');
        resetToggle.style.cssText =
          'border:1px solid #f0c674;border-radius:9px;padding:9px 11px;background:#49391e;color:#ffe2a3;font-weight:800;cursor:pointer';
        const message = el('span');
        message.style.cssText = 'align-self:center;color:#c0d2e2;font-size:10px';
        const updates = () => ({
          name: n.input.value.trim(),
          bagian: b.input.value.trim(),
          kelompok_form: g.input.value,
        });
        save.addEventListener('click', async () => {
          save.disabled = true;
          message.textContent = 'Menyimpan…';
          try {
            await editEmployee(employee.id, updates());
            message.textContent = 'Perubahan tersimpan.';
            await load();
          } catch (error) {
            message.textContent = error.message || 'Gagal menyimpan.';
          } finally {
            save.disabled = false;
          }
        });
        approve.addEventListener('click', async () => {
          approve.disabled = true;
          save.disabled = true;
          message.textContent =
            employee.status === 'active'
              ? 'Menyinkronkan master pegawai…'
              : 'Menyimpan dan menyetujui…';
          try {
            if (employee.status !== 'active') await editEmployee(employee.id, updates());
            await approveEmployee(employee.id);
            message.textContent =
              employee.status === 'active'
                ? 'Master pegawai berhasil disinkronkan.'
                : 'Akun disetujui di kedua aplikasi.';
            await load();
          } catch (error) {
            message.textContent = error.message || 'Gagal menyetujui akun.';
            approve.disabled = false;
            save.disabled = false;
          }
        });

        const resetForm = el('form');
        resetForm.hidden = true;
        resetForm.style.cssText =
          'display:none;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:10px;padding:12px;border:1px solid #715b32;border-radius:10px;background:rgba(45,34,17,.45)';
        const newPin = pinField('PIN BARU');
        const confirmPin = pinField('ULANGI PIN BARU');
        const resetSubmit = el('button', 'Simpan PIN baru');
        resetSubmit.type = 'submit';
        resetSubmit.style.cssText =
          'align-self:end;min-height:40px;border:0;border-radius:9px;padding:9px 13px;background:#f0c674;color:#2d2413;font-weight:900;cursor:pointer';
        const cancelReset = el('button', 'Batal');
        cancelReset.type = 'button';
        cancelReset.style.cssText =
          'align-self:end;min-height:40px;border:1px solid #6b88a2;border-radius:9px;padding:9px 11px;background:#183551;color:#fff;font-weight:800;cursor:pointer';
        const resetMessage = el('div');
        resetMessage.setAttribute('role', 'status');
        resetMessage.style.cssText =
          'grid-column:1/-1;color:#ffe2a3;font-size:11px;line-height:1.5';
        const setResetDuplicateState = (duplicate) => {
          resetSubmit.style.background = duplicate ? '#ef4444' : '#f0c674';
          resetSubmit.style.color = duplicate ? '#fff' : '#2d2413';
          resetMessage.style.color = duplicate ? '#ffd0d0' : '#ffe2a3';
        };
        const clearResetDuplicateState = () => setResetDuplicateState(false);
        newPin.input.addEventListener('input', clearResetDuplicateState);
        confirmPin.input.addEventListener('input', clearResetDuplicateState);
        resetForm.append(newPin.wrap, confirmPin.wrap, resetSubmit, cancelReset, resetMessage);
        resetForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!/^\d{6}$/.test(newPin.input.value)) {
            clearResetDuplicateState();
            resetMessage.textContent = 'PIN baru harus tepat 6 digit angka.';
            newPin.input.focus();
            return;
          }
          if (newPin.input.value !== confirmPin.input.value) {
            clearResetDuplicateState();
            resetMessage.textContent = 'Konfirmasi PIN tidak sama.';
            confirmPin.input.focus();
            return;
          }
          resetSubmit.disabled = true;
          resetToggle.disabled = true;
          resetMessage.textContent = 'Menyimpan PIN baru di Payroll dan Inventory…';
          try {
            await resetEmployeePin(employee.id, newPin.input.value);
            newPin.input.value = '';
            confirmPin.input.value = '';
            resetForm.hidden = true;
            resetForm.style.display = 'none';
            resetToggle.setAttribute('aria-expanded', 'false');
            resetMessage.textContent = '';
            message.textContent =
              'PIN baru tersimpan di Payroll dan Inventory. Sampaikan PIN tersebut langsung dan secara pribadi kepada pegawai; jangan bagikan di grup. Akun dan bagian pegawai tetap sama.';
          } catch (error) {
            const detail = error.message || 'Gagal mereset PIN.';
            const duplicate =
              /PIN(?:_ALREADY_EXISTS|.*(?:digunakan|dipakai|used|already exists|already in use))|duplicate/i.test(
                detail,
              );
            setResetDuplicateState(duplicate);
            if (duplicate) {
              newPin.input.value = '';
              confirmPin.input.value = '';
              newPin.input.focus();
            }
            resetMessage.textContent = detail;
          } finally {
            resetSubmit.disabled = false;
            resetToggle.disabled = false;
          }
        });
        resetToggle.addEventListener('click', () => {
          resetForm.hidden = !resetForm.hidden;
          resetForm.style.display = resetForm.hidden ? 'none' : 'grid';
          resetToggle.setAttribute('aria-expanded', String(!resetForm.hidden));
          if (!resetForm.hidden) newPin.input.focus();
        });
        cancelReset.addEventListener('click', () => {
          newPin.input.value = '';
          confirmPin.input.value = '';
          resetForm.hidden = true;
          resetForm.style.display = 'none';
          resetToggle.setAttribute('aria-expanded', 'false');
          resetMessage.textContent = '';
        });

        if (employee.status === 'rejected') {
          const permanentlyDelete = el('button', 'Hapus Permanen');
          permanentlyDelete.type = 'button';
          permanentlyDelete.style.cssText =
            'border:0;border-radius:9px;padding:9px 11px;background:#b91c1c;color:#fff;font-weight:900;cursor:pointer';
          permanentlyDelete.addEventListener('click', async () => {
            const confirmed = window.confirm(
              `Hapus permanen akun ${employee.name || 'ini'}? Akun dan master akan dihapus dari Payroll dan Inventory.`,
            );
            if (!confirmed) return;
            permanentlyDelete.disabled = true;
            message.textContent = 'Menghapus permanen di Payroll dan Inventory…';
            try {
              await permanentlyDeleteEmployee(employee.id);
              await load();
            } catch (error) {
              message.textContent = error.message || 'Gagal menghapus permanen.';
              permanentlyDelete.disabled = false;
            }
          });
          actions.append(permanentlyDelete);
        }

        actions.append(save, approve, resetToggle, message);
        card.append(top, fields, actions, resetForm);
        (groupLists.get(employee.status) || groupLists.get('rejected')).append(card);
      }
    } catch (error) {
      status.textContent = error.message || 'Tidak dapat memuat daftar pegawai.';
    } finally {
      reload.disabled = false;
    }
  };
  reload.addEventListener('click', load);
  window.reloadEmployeeApprovals = load;
  load();
}

const waitForPayroll = () => {
  if (!document.getElementById('settingPage')) return;
  if (window.__payrollBooted) {
    mount();
    return;
  }
  setTimeout(waitForPayroll, 80);
};
waitForPayroll();
