// employee.jsx — Employee-facing screens

// ------ Employee Home ------
function EmployeeHome({ t, lang, onNav, viewMode, currency }) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t('greetingMorning') : hour < 18 ? t('greetingAfternoon') : t('greetingEvening');
  const firstName = ME.name.split(' ')[0];

  const pendingCount = MY_CLAIMS.filter(c => c.status === 'pending').length;
  const nextLeave = LEAVE_TYPES[0];

  const quickActions = [
    { id: 'reimbursement', label: 'newReimbursement', icon: IconReceipt, color: COLORS.accent, target: 'reimb-new' },
    { id: 'leave', label: 'newLeave', icon: IconCalendar, color: '#6366F1', target: 'leave-new' },
    { id: 'travel', label: 'newTravel', icon: IconPlane, color: '#0EA5E9', target: 'travel-new' },
    { id: 'payslip', label: 'viewPayslip', icon: IconWallet, color: '#059669', target: 'payslip' },
  ];

  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      {/* header */}
      <div style={{
        padding: '16px 18px 20px',
        background: 'linear-gradient(180deg, #FFFFFF 0%, #F4F6F9 100%)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar initials={ME.avatar} size={44} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: COLORS.ink3 }}>{greeting},</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink, letterSpacing: -0.2 }}>{firstName}</div>
          </div>
          <button style={{
            width: 40, height: 40, borderRadius: 12,
            background: '#fff', border: `1px solid ${COLORS.line}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            position: 'relative',
          }}>
            <IconBell size={20} color={COLORS.ink2} />
            <span style={{
              position: 'absolute', top: 8, right: 9, width: 7, height: 7,
              background: COLORS.danger, borderRadius: 999, border: '1.5px solid #fff',
            }} />
          </button>
        </div>
      </div>

      {/* quick actions */}
      <div style={{ padding: '0 14px' }}>
        <div style={{
          background: '#fff', border: `1px solid ${COLORS.line}`,
          borderRadius: 16, padding: 12, display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)', gap: 4,
        }}>
          {quickActions.map(qa => {
            const Ic = qa.icon;
            return (
              <button key={qa.id} onClick={() => onNav(qa.target)} style={{
                background: 'none', border: 0, cursor: 'pointer',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                padding: '10px 4px',
              }}>
                <div style={{
                  width: 44, height: 44, borderRadius: 12,
                  background: COLORS.surfaceMuted,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Ic size={22} color={qa.color} stroke={1.8} />
                </div>
                <span style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink2, textAlign: 'center', lineHeight: 1.2 }}>
                  {t(qa.label)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* balances row */}
      <SectionTitle>{t('overview')}</SectionTitle>
      <div style={{ padding: '0 14px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Card padded={false} onClick={() => onNav('leave')}>
          <div style={{ padding: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3, letterSpacing: 0.3, textTransform: 'uppercase' }}>{t('annualLeave')}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 6 }}>
              <span style={{ fontSize: 28, fontWeight: 700, color: COLORS.ink, letterSpacing: -0.5 }}>{nextLeave.balance}</span>
              <span style={{ fontSize: 13, color: COLORS.ink3 }}>/ {nextLeave.total} {t('days')}</span>
            </div>
            <div style={{ marginTop: 10, height: 4, background: COLORS.lineSoft, borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${(nextLeave.balance / nextLeave.total) * 100}%`, height: '100%', background: COLORS.accent }} />
            </div>
          </div>
        </Card>
        <Card padded={false} onClick={() => onNav('payslip')}>
          <div style={{ padding: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3, letterSpacing: 0.3, textTransform: 'uppercase' }}>{t('netPay')}</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: COLORS.ink, marginTop: 8, letterSpacing: -0.3 }}>
              {formatIDR(PAYSLIP.netPay)}
            </div>
            <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 4 }}>{PAYSLIP.period}</div>
          </div>
        </Card>
      </div>

      {/* pending claims preview */}
      <SectionTitle action={t('seeAll')} onAction={() => onNav('reimb')}>{t('reimbursements')}</SectionTitle>
      <div style={{ margin: '0 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
        {MY_CLAIMS.slice(0, 3).map((c, i) => (
          <div key={c.id} style={{ borderBottom: i < 2 ? `1px solid ${COLORS.lineSoft}` : 'none' }}>
            <ClaimRow claim={c} t={t} onClick={() => onNav('reimb-detail', c)} />
          </div>
        ))}
      </div>

      {/* recent */}
      <SectionTitle>{t('recent')}</SectionTitle>
      <div style={{ margin: '0 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14 }}>
        {RECENT_ACTIVITY.map((a, i) => (
          <div key={a.id} style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: 14, borderBottom: i < RECENT_ACTIVITY.length - 1 ? `1px solid ${COLORS.lineSoft}` : 'none',
          }}>
            <div style={{
              width: 8, height: 8, borderRadius: 8, flexShrink: 0,
              background: a.kind === 'leave_approved' ? COLORS.success : a.kind === 'claim_submitted' ? COLORS.accent : COLORS.ink4,
            }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, color: COLORS.ink, fontWeight: 500 }}>{a.text}</div>
              <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>{a.sub}</div>
            </div>
            <div style={{ fontSize: 12, color: COLORS.ink4 }}>{a.time}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ------ Reimbursement list ------
function ReimbList({ t, onNav, viewMode }) {
  const [filter, setFilter] = React.useState('all');
  const filtered = filter === 'all' ? MY_CLAIMS : MY_CLAIMS.filter(c => c.status === filter);

  const filters = [
    { id: 'all', label: t('all') },
    { id: 'pending', label: t('pending') },
    { id: 'approved', label: t('approved') },
    { id: 'rejected', label: t('rejected') },
  ];

  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={t('reimbursements')} onBack={() => onNav('home')} />
      {/* filter chips */}
      <div style={{ display: 'flex', gap: 8, padding: '14px 14px 8px', overflowX: 'auto' }}>
        {filters.map(f => (
          <button key={f.id} onClick={() => setFilter(f.id)} style={{
            padding: '7px 14px', borderRadius: 999,
            background: filter === f.id ? COLORS.primary : '#fff',
            color: filter === f.id ? '#fff' : COLORS.ink2,
            border: `1px solid ${filter === f.id ? COLORS.primary : COLORS.line}`,
            fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
          }}>{f.label}</button>
        ))}
      </div>

      {viewMode === 'table' ? (
        <div style={{ margin: '6px 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: COLORS.surfaceMuted }}>
                <th style={{ padding: '10px', textAlign: 'left', fontSize: 11, color: COLORS.ink3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3 }}>ID</th>
                <th style={{ padding: '10px', textAlign: 'left', fontSize: 11, color: COLORS.ink3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3 }}>Cat</th>
                <th style={{ padding: '10px', textAlign: 'right', fontSize: 11, color: COLORS.ink3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3 }}>{t('amount')}</th>
                <th style={{ padding: '10px', textAlign: 'right', fontSize: 11, color: COLORS.ink3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3 }}></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(c => <ClaimRow key={c.id} claim={c} t={t} mode="table" onClick={() => onNav('reimb-detail', c)} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ margin: '6px 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          {filtered.map(c => <ClaimRow key={c.id} claim={c} t={t} onClick={() => onNav('reimb-detail', c)} />)}
        </div>
      )}

      <FAB onClick={() => onNav('reimb-new')} />
    </div>
  );
}

// ------ New Reimbursement (multi-step) ------
function ReimbNew({ t, onNav }) {
  const [step, setStep] = React.useState(1);
  const [form, setForm] = React.useState({
    category: '', amount: '', date: '2026-04-18', merchant: '', description: '',
    costCenter: ME.costCenter, attachment: null,
  });

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const canNext = step === 1 ? !!form.category :
                  step === 2 ? !!form.amount && !!form.merchant : true;

  if (step === 4) {
    return (
      <div style={{ background: '#fff', minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
        <TopBar title="" onBack={() => onNav('home')} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <div style={{
            width: 72, height: 72, borderRadius: 36,
            background: COLORS.successSoft,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            marginBottom: 16,
          }}>
            <IconCheck size={36} color={COLORS.success} stroke={2.4} />
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.ink, marginBottom: 6 }}>{t('claimSubmitted')}</div>
          <div style={{ fontSize: 14, color: COLORS.ink3, marginBottom: 28, maxWidth: 280 }}>{t('claimSubmittedDesc')}</div>
          <div style={{
            background: COLORS.surfaceMuted, borderRadius: 12, padding: 16,
            width: '100%', maxWidth: 320, textAlign: 'left', marginBottom: 28,
          }}>
            <Row label="ID" value={'RMB-0442'} />
            <Row label={t('amount')} value={formatIDR(parseInt(form.amount) || 0)} />
            <Row label={t('approver')} value={ME.manager} />
          </div>
          <div style={{ display: 'flex', gap: 10, width: '100%', maxWidth: 320 }}>
            <Button variant="secondary" onClick={() => onNav('home')} style={{ flex: 1 }}>{t('backHome')}</Button>
            <Button onClick={() => onNav('reimb')} style={{ flex: 1 }}>{t('viewDetails')}</Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: COLORS.bg, minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      <TopBar title={t('newClaim')} onBack={() => step > 1 ? setStep(step - 1) : onNav('home')} />
      {/* progress */}
      <div style={{ display: 'flex', gap: 6, padding: '12px 16px', background: '#fff', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
        {[1, 2, 3].map(i => (
          <div key={i} style={{ flex: 1, height: 3, borderRadius: 3, background: i <= step ? COLORS.primary : COLORS.lineSoft }} />
        ))}
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        {step === 1 && (
          <>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink, marginBottom: 6 }}>{t('selectCategory')}</div>
            <div style={{ fontSize: 13, color: COLORS.ink3, marginBottom: 18 }}>Pick the type of expense you're claiming.</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {CLAIM_CATEGORIES.map(c => (
                <CategoryTile key={c.id} cat={c} t={t}
                  selected={form.category === c.id}
                  onClick={() => set('category', c.id)} />
              ))}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink, marginBottom: 18 }}>Details</div>
            <Field label={t('amount')} required>
              <Input value={form.amount} onChange={v => set('amount', v.replace(/\D/g, ''))} type="tel"
                prefix="IDR" placeholder="0" />
            </Field>
            <Field label={t('date')} required>
              <Input value={form.date} onChange={v => set('date', v)} type="date" />
            </Field>
            <Field label={t('merchant')} required>
              <Input value={form.merchant} onChange={v => set('merchant', v)} placeholder="e.g. Bluebird, Sushi Tei" />
            </Field>
            <Field label={t('costCenter')}>
              <Select value={form.costCenter} onChange={v => set('costCenter', v)} options={COST_CENTERS} />
            </Field>
            <Field label={t('description')}>
              <Textarea value={form.description} onChange={v => set('description', v)} placeholder="Short note for approver" />
            </Field>
            <Field label={t('attachReceipt')} required>
              <button onClick={() => set('attachment', 'receipt.jpg')} style={{
                width: '100%', padding: '20px 16px', background: '#fff',
                border: `1.5px dashed ${form.attachment ? COLORS.accent : COLORS.line}`,
                borderRadius: 12, cursor: 'pointer',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
              }}>
                {form.attachment ? (
                  <>
                    <IconCheck size={24} color={COLORS.accent} />
                    <div style={{ fontSize: 13, color: COLORS.accent, fontWeight: 600 }}>receipt.jpg attached</div>
                  </>
                ) : (
                  <>
                    <IconCamera size={26} color={COLORS.ink3} />
                    <div style={{ fontSize: 13, color: COLORS.ink3 }}>{t('tapToUpload')}</div>
                  </>
                )}
              </button>
            </Field>
          </>
        )}

        {step === 3 && (
          <>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink, marginBottom: 18 }}>{t('reviewSubmit')}</div>
            <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, padding: 4 }}>
              <Row label={t('selectCategory')} value={t((CLAIM_CATEGORIES.find(c => c.id === form.category) || {}).key)} />
              <Row label={t('amount')} value={formatIDR(parseInt(form.amount) || 0)} strong />
              <Row label={t('date')} value={form.date} />
              <Row label={t('merchant')} value={form.merchant} />
              <Row label={t('costCenter')} value={form.costCenter} />
              {form.description && <Row label={t('description')} value={form.description} />}
              <Row label={t('attachReceipt')} value={form.attachment || '—'} last />
            </div>
            <div style={{
              marginTop: 14, padding: 14,
              background: COLORS.surfaceMuted, borderRadius: 12,
              display: 'flex', alignItems: 'flex-start', gap: 10,
            }}>
              <Avatar initials="BM" size={32} />
              <div>
                <div style={{ fontSize: 12, color: COLORS.ink3, marginBottom: 2 }}>{t('approver')}</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>{ME.manager}</div>
                <div style={{ fontSize: 12, color: COLORS.ink3 }}>HR Manager · First approver</div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* bottom bar */}
      <div style={{
        padding: 14, background: '#fff',
        borderTop: `1px solid ${COLORS.lineSoft}`,
        display: 'flex', gap: 10,
      }}>
        {step > 1 && <Button variant="secondary" onClick={() => setStep(step - 1)} style={{ flex: 1 }}>{t('back')}</Button>}
        <Button onClick={() => step < 3 ? setStep(step + 1) : setStep(4)} disabled={!canNext} style={{ flex: 2 }}>
          {step < 3 ? t('next') : t('submit')}
        </Button>
      </div>
    </div>
  );
}

function Row({ label, value, strong, last }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      gap: 12, padding: '12px 14px',
      borderBottom: last ? 'none' : `1px solid ${COLORS.lineSoft}`,
    }}>
      <div style={{ fontSize: 13, color: COLORS.ink3 }}>{label}</div>
      <div style={{ fontSize: strong ? 16 : 14, fontWeight: strong ? 700 : 500, color: COLORS.ink, textAlign: 'right', maxWidth: '65%' }}>{value}</div>
    </div>
  );
}

// ------ Reimbursement detail ------
function ReimbDetail({ claim, t, onNav }) {
  const cat = CLAIM_CATEGORIES.find(c => c.id === claim.category) || CLAIM_CATEGORIES[0];
  return (
    <div style={{ background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={claim.id} onBack={() => onNav('reimb')} />
      <div style={{ padding: '20px 16px', background: '#fff', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
        <StatusBadge status={claim.status} t={t} />
        <div style={{ fontSize: 34, fontWeight: 700, color: COLORS.ink, marginTop: 10, letterSpacing: -0.8 }}>{formatIDR(claim.amount)}</div>
        <div style={{ fontSize: 14, color: COLORS.ink3, marginTop: 2 }}>{t(cat.key)} · {claim.date}</div>
      </div>

      <div style={{ padding: '16px 14px' }}>
        <Card>
          <Row label={t('merchant')} value={claim.merchant} />
          <Row label={t('description')} value={claim.desc} />
          <Row label={t('costCenter')} value={ME.costCenter} />
          <Row label={t('approver')} value={claim.approver} last />
        </Card>

        {/* timeline */}
        <div style={{ marginTop: 18, background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, padding: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 12 }}>Approval flow</div>
          <Timeline steps={[
            { label: 'Submitted', by: ME.name, done: true, time: claim.date },
            { label: 'HR review', by: claim.approver, done: claim.status !== 'pending', time: claim.status !== 'pending' ? 'Today' : 'Pending' },
            { label: 'Finance payout', by: 'Finance team', done: claim.status === 'approved', time: claim.status === 'approved' ? '+2 business days' : '—' },
          ]} />
        </div>

        {/* receipt preview */}
        <div style={{ marginTop: 18, background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, padding: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 10 }}>Receipt</div>
          <div style={{
            height: 180, borderRadius: 10, background: `repeating-linear-gradient(135deg, ${COLORS.surfaceMuted} 0 12px, #fff 12px 24px)`,
            border: `1px solid ${COLORS.lineSoft}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: COLORS.ink4 }}>receipt-{claim.id.toLowerCase()}.jpg</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Timeline({ steps }) {
  return (
    <div>
      {steps.map((s, i) => (
        <div key={i} style={{ display: 'flex', gap: 12, paddingBottom: i < steps.length - 1 ? 16 : 0, position: 'relative' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{
              width: 18, height: 18, borderRadius: 9,
              background: s.done ? COLORS.success : '#fff',
              border: `2px solid ${s.done ? COLORS.success : COLORS.line}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              {s.done && <IconCheck size={10} color="#fff" stroke={3} />}
            </div>
            {i < steps.length - 1 && <div style={{ flex: 1, width: 2, background: COLORS.lineSoft, marginTop: 2, minHeight: 22 }} />}
          </div>
          <div style={{ flex: 1, paddingBottom: 4 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>{s.label}</div>
            <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>{s.by} · {s.time}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ------ Leave list / new ------
function LeaveHome({ t, onNav }) {
  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={t('leave')} onBack={() => onNav('home')} />
      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3, letterSpacing: 0.3, textTransform: 'uppercase', marginBottom: 10 }}>{t('leaveBalance')}</div>
        <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          {LEAVE_TYPES.map((lt, i) => (
            <div key={lt.id} style={{
              padding: '14px 16px',
              borderBottom: i < LEAVE_TYPES.length - 1 ? `1px solid ${COLORS.lineSoft}` : 'none',
              display: 'flex', alignItems: 'center', gap: 12,
            }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>{lt.label.en}</div>
                <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>{t('used')}: {lt.used} · {t('available')}: {lt.balance}</div>
              </div>
              <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.ink, letterSpacing: -0.5 }}>{lt.balance}</div>
            </div>
          ))}
        </div>
      </div>
      <FAB onClick={() => onNav('leave-new')} icon={<IconPlus size={26} color="#fff" stroke={2.2} />} />
    </div>
  );
}

function LeaveNew({ t, onNav }) {
  const [type, setType] = React.useState('');
  const [start, setStart] = React.useState('2026-04-22');
  const [end, setEnd] = React.useState('2026-04-24');
  const [reason, setReason] = React.useState('');
  const days = 3;

  return (
    <div style={{ background: COLORS.bg, minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      <TopBar title={t('requestLeave')} onBack={() => onNav('leave')} />
      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        <Field label={t('leaveType')} required>
          <Select value={type} onChange={setType} placeholder={t('selectCategory')}
            options={LEAVE_TYPES.map(lt => ({ value: lt.id, label: `${lt.label.en} — ${lt.balance} ${t('days')} left` }))} />
        </Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Field label={t('startDate')}><Input type="date" value={start} onChange={setStart} /></Field>
          <Field label={t('endDate')}><Input type="date" value={end} onChange={setEnd} /></Field>
        </div>
        <div style={{
          background: COLORS.accentSoft, borderRadius: 12, padding: 14,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14,
        }}>
          <div style={{ fontSize: 13, color: COLORS.ink2 }}>Total {t('days')}</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.accent }}>{days} {t('days')}</div>
        </div>
        <Field label={t('reason')}>
          <Textarea value={reason} onChange={setReason} placeholder="Family trip, wedding, etc." rows={4} />
        </Field>
      </div>
      <div style={{ padding: 14, background: '#fff', borderTop: `1px solid ${COLORS.lineSoft}`, display: 'flex', gap: 10 }}>
        <Button variant="secondary" onClick={() => onNav('leave')} style={{ flex: 1 }}>{t('cancel')}</Button>
        <Button onClick={() => onNav('leave')} style={{ flex: 2 }}>{t('submit')}</Button>
      </div>
    </div>
  );
}

// ------ Payslip ------
function PayslipView({ t, onNav }) {
  const totalEarn = PAYSLIP.earnings.reduce((s, e) => s + e.amount, 0);
  const totalDed = PAYSLIP.deductions.reduce((s, e) => s + e.amount, 0);

  return (
    <div style={{ background: COLORS.bg, minHeight: '100%', paddingBottom: 100 }}>
      <TopBar title={t('payslip')} onBack={() => onNav('home')}
        right={<button style={{ background: 'none', border: 0, cursor: 'pointer', padding: 6 }}><IconDownload size={22} color={COLORS.ink2} /></button>} />

      <div style={{
        background: COLORS.primary, color: '#fff',
        padding: '22px 20px 28px',
      }}>
        <div style={{ fontSize: 13, opacity: 0.7 }}>{t('payPeriod')}</div>
        <div style={{ fontSize: 16, fontWeight: 600, marginTop: 2 }}>{PAYSLIP.period}</div>
        <div style={{ fontSize: 13, opacity: 0.7, marginTop: 18 }}>{t('netPay')}</div>
        <div style={{ fontSize: 36, fontWeight: 700, letterSpacing: -0.8, marginTop: 2 }}>{formatIDR(PAYSLIP.netPay)}</div>
      </div>

      <div style={{ padding: '16px 14px' }}>
        <Card>
          <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 12 }}>{t('earnings')}</div>
          {PAYSLIP.earnings.map((e, i) => (
            <div key={e.key} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: i < PAYSLIP.earnings.length - 1 ? `1px solid ${COLORS.lineSoft}` : 'none' }}>
              <div style={{ fontSize: 14, color: COLORS.ink2 }}>{t(e.key)}</div>
              <div style={{ fontSize: 14, color: COLORS.ink, fontWeight: 600 }}>{formatIDR(e.amount)}</div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 0', borderTop: `1px solid ${COLORS.line}`, marginTop: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink }}>Total</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.ink }}>{formatIDR(totalEarn)}</div>
          </div>
        </Card>

        <div style={{ height: 12 }} />

        <Card>
          <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 12 }}>{t('deductions')}</div>
          {PAYSLIP.deductions.map((e, i) => (
            <div key={e.key} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: i < PAYSLIP.deductions.length - 1 ? `1px solid ${COLORS.lineSoft}` : 'none' }}>
              <div style={{ fontSize: 14, color: COLORS.ink2 }}>{t(e.key)}</div>
              <div style={{ fontSize: 14, color: COLORS.ink, fontWeight: 600 }}>−{formatIDR(e.amount)}</div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 0', borderTop: `1px solid ${COLORS.line}`, marginTop: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink }}>Total</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.ink }}>−{formatIDR(totalDed)}</div>
          </div>
        </Card>

        <Button variant="secondary" onClick={() => {}} style={{ width: '100%', marginTop: 18 }}
          icon={<IconDownload size={18} />}>{t('downloadPdf')}</Button>
      </div>
    </div>
  );
}

// ------ Business Travel new ------
function TravelNew({ t, onNav }) {
  const [type, setType] = React.useState('domestic');
  const [dest, setDest] = React.useState('');
  const [start, setStart] = React.useState('2026-04-28');
  const [end, setEnd] = React.useState('2026-05-01');
  const [purpose, setPurpose] = React.useState('');
  const [km, setKm] = React.useState('');

  const days = 4;
  const perDiem = type === 'domestic' ? 250000 : 500000;
  const vehicle = (parseInt(km) || 0) * 2000;
  const total = perDiem * days + vehicle;

  return (
    <div style={{ background: COLORS.bg, minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      <TopBar title={t('newTrip')} onBack={() => onNav('home')} />
      <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
        <Field label="Trip type">
          <div style={{ display: 'flex', gap: 8 }}>
            {[{ id: 'domestic', label: t('domestic') }, { id: 'international', label: t('international') }].map(opt => (
              <button key={opt.id} onClick={() => setType(opt.id)} style={{
                flex: 1, height: 46, borderRadius: 10,
                background: type === opt.id ? COLORS.primary : '#fff',
                color: type === opt.id ? '#fff' : COLORS.ink2,
                border: `1px solid ${type === opt.id ? COLORS.primary : COLORS.line}`,
                fontSize: 14, fontWeight: 600, cursor: 'pointer',
              }}>{opt.label}</button>
            ))}
          </div>
        </Field>
        <Field label={t('destination')} required>
          <Input value={dest} onChange={setDest} placeholder={type === 'domestic' ? 'e.g. Surabaya, Bali' : 'e.g. Singapore, Hanoi'} />
        </Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Field label={t('startDate')}><Input type="date" value={start} onChange={setStart} /></Field>
          <Field label={t('endDate')}><Input type="date" value={end} onChange={setEnd} /></Field>
        </div>
        <Field label={t('purpose')}>
          <Textarea value={purpose} onChange={setPurpose} placeholder="Client visit, conference, recruiting..." />
        </Field>
        <Field label={`${t('vehicle')} (${t('km')})`} hint="IDR 2,000 per km — leave blank if not using personal vehicle">
          <Input type="tel" value={km} onChange={v => setKm(v.replace(/\D/g, ''))} suffix={t('km')} placeholder="0" />
        </Field>

        {/* per-diem calc */}
        <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, padding: 16, marginTop: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 12 }}>{t('estAllowance')}</div>
          <CalcRow label={`${t('perDiem')} × ${days} ${t('days')}`} value={formatIDR(perDiem * days)} />
          {vehicle > 0 && <CalcRow label={`${t('vehicle')} × ${km} ${t('km')}`} value={formatIDR(vehicle)} />}
          <div style={{ borderTop: `1px dashed ${COLORS.line}`, marginTop: 8, paddingTop: 12,
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>Total</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.accent, letterSpacing: -0.4 }}>{formatIDR(total)}</div>
          </div>
        </div>
      </div>
      <div style={{ padding: 14, background: '#fff', borderTop: `1px solid ${COLORS.lineSoft}`, display: 'flex', gap: 10 }}>
        <Button variant="secondary" onClick={() => onNav('home')} style={{ flex: 1 }}>{t('cancel')}</Button>
        <Button onClick={() => onNav('home')} style={{ flex: 2 }}>{t('submit')}</Button>
      </div>
    </div>
  );
}

function CalcRow({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
      <div style={{ fontSize: 13, color: COLORS.ink3 }}>{label}</div>
      <div style={{ fontSize: 14, color: COLORS.ink, fontWeight: 500 }}>{value}</div>
    </div>
  );
}

Object.assign(window, {
  EmployeeHome, ReimbList, ReimbNew, ReimbDetail, LeaveHome, LeaveNew, PayslipView, TravelNew, Row,
});
