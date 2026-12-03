'use client';

import Link from 'next/link';
import { motion, AnimatePresence } from 'motion/react';
import { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { collection, addDoc, serverTimestamp, query, orderBy, getDocs, writeBatch, doc, getDoc, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isMusicianAvailable, getCurrentMilitaryStatus, getEffectiveMilitaryLeave } from '@/lib/military-status';
import { sortByRankThenName } from '@/lib/sort-military';
import { fmtDate, getTodayYMD, normalizeDateToYMD } from '@/lib/format-date';
import { useFirebase } from '@/components/providers/firebase-provider';
import { MilitaryStatusBadge } from '@/components/ui/military-status-badge';
import { buildRange } from '@/components/scales/availability-board';

const OPM_OPTIONS = [
  '12º BPM',
  '13º BPM',
  '17º BPM',
  '20º BPM',
  '22º BPM',
  '23º BPM',
  '33º BPM',
  'BOPE',
  'BPMOA',
  'BPRv',
  'BPTran',
  'Casa Militar da Governadoria',
  'Quartel do Comando Geral',
  'RPMon',
  'Outra Unidade...'
];

const MODALITY_OPTIONS = [
  { id: 'rpa', label: 'Viatura (RPA - Radiopatrulha Auto)', icon: 'local_police', defaultHours: 12 },
  { id: 'modulo', label: 'Módulo Móvel / Ponto Base (PB)', icon: 'pin_drop', defaultHours: 8 },
  { id: 'pe', label: 'Policiamento Ostensivo a Pé', icon: 'directions_walk', defaultHours: 6 },
  { id: 'transito', label: 'Operação de Trânsito / Fiscalização', icon: 'traffic', defaultHours: 8 },
  { id: 'evento', label: 'Evento de Grande Porte / Praça Esportiva', icon: 'stadium', defaultHours: 8 },
  { id: 'guarda', label: 'Guarda e Segurança de Quartel Externo', icon: 'security', defaultHours: 12 },
  { id: 'apoio', label: 'Apoio Operacional Extraordinário', icon: 'shield', defaultHours: 8 },
];

export default function AdminNewOperationalScalePage() {
  const router = useRouter();
  const { user, profile, loading: authLoading } = useFirebase();

  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [musicians, setMusicians] = useState<any[]>([]);
  const [searchMember, setSearchMember] = useState('');

  // Formulário Operacional
  const [date, setDate] = useState(getTodayYMD());
  const [startTime, setStartTime] = useState('07:00');
  const [endTime, setEndTime] = useState('19:00');
  const [selectedOpm, setSelectedOpm] = useState(OPM_OPTIONS[0]);
  const [customOpm, setCustomOpm] = useState('');
  const [modality, setModality] = useState(MODALITY_OPTIONS[0].label);
  const [viaturaPrefix, setViaturaPrefix] = useState('VTR-');
  const [uniform, setUniform] = useState('4º RUPM Operacional (Colete Balístico + Cobertura)');
  const [armament, setArmament] = useState('Pistola Cal. 9mm + Colete Balístico Nível III-A + Espargidor + Algemas');
  const [locationMission, setLocationMission] = useState('');
  const [notes, setNotes] = useState('');

  // Equipe Operacional
  const [serviceChiefId, setServiceChiefId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [selectedPatrolMemberIds, setSelectedPatrolMemberIds] = useState<string[]>([]);

  // Verificação de permissões do Gestor
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push('/login');
      return;
    }
    const role = (profile?.role || '').toLowerCase();
    if (role !== 'admin' && role !== 'master' && role !== 'manager') {
      router.push('/dashboard');
    }
  }, [user, profile, authLoading, router]);

  // Carregar Efetivo
  useEffect(() => {
    const fetchMusicians = async () => {
      try {
        const q = query(collection(db, 'profiles'), orderBy('name', 'asc'));
        const snap = await getDocs(q);
        const docs = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(sortByRankThenName);
        setMusicians(docs);
      } catch (err) {
        console.error('Erro ao buscar efetivo:', err);
      }
    };
    fetchMusicians();
  }, []);

  // Cálculo da Carga Horária estimada
  const durationHours = useMemo(() => {
    try {
      if (!startTime || !endTime) return 0;
      const [startH, startM] = startTime.split(':').map(Number);
      const [endH, endM] = endTime.split(':').map(Number);
      let diff = (endH + endM / 60) - (startH + startM / 60);
      if (diff <= 0) diff += 24; // Turno que cruza a meia-noite (ex: 19:00 as 07:00)
      return Math.round(diff * 10) / 10;
    } catch {
      return 0;
    }
  }, [startTime, endTime]);

  // Label amigável do militar (Posto/Graduação + Nome de Guerra)
  const getMusicianLabel = (m: any) => {
    if (!m) return '';
    return `${m.rank || ''} ${m.war_name || m.name || ''}`.trim();
  };

  // Escalas já existentes na data selecionada (para aviso autorizável de conflito de horário)
  const [existingDateScales, setExistingDateScales] = useState<any[]>([]);
  const [authorizedDuplicateIds, setAuthorizedDuplicateIds] = useState<string[]>([]);

  useEffect(() => {
    setAuthorizedDuplicateIds([]);
    if (!date) {
      setExistingDateScales([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const q = query(collection(db, 'scales'), where('date', '==', date));
        const snap = await getDocs(q);
        if (cancelled) return;
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter((d: any) => !d.isForecast && d.classification !== 'folga');
        setExistingDateScales(list);
      } catch (err) {
        console.warn('Erro ao consultar escalas existentes na data:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [date]);

  const timesOverlapOp = (aStart: string, aEnd: string, bStart: string, bEnd: string) => {
    if (!aStart || !bStart) return false;
    if (aStart === bStart) return true;
    const rA = buildRange(aStart, aEnd);
    const rB = buildRange(bStart, bEnd);
    if (rA.start === null || rB.start === null) return false;
    const endA = rA.end ?? rA.start + 1;
    const endB = rB.end ?? rB.start + 1;
    return rA.start < endB && rB.start < endA;
  };

  const findOpConflictTitle = (uid: string): string | null => {
    for (const s of existingDateScales) {
      const sStart = s.departureTime || s.startTime || s.time || '';
      const sEnd = s.returnTime || s.endTime || '';
      if (!timesOverlapOp(startTime, endTime, sStart, sEnd)) continue;
      const inScale =
        s.serviceChief?.id === uid ||
        s.driver?.id === uid ||
        (Array.isArray(s.musicians) && s.musicians.some((m: any) => (typeof m === 'object' ? m?.id : m) === uid)) ||
        s.expediente?.regenteMaestroId === uid ||
        s.expediente?.regenteId === uid ||
        s.expediente?.arquivoId === uid ||
        s.expediente?.sargenteacaoId === uid ||
        s.expediente?.p4FinancasTransporteId === uid ||
        (Array.isArray(s.expediente?.administrativo) && s.expediente.administrativo.some((m: any) => m?.id === uid)) ||
        (Array.isArray(s.expediente?.obra) && s.expediente.obra.some((m: any) => m?.id === uid)) ||
        (Array.isArray(s.expediente?.permanencia) && s.expediente.permanencia.some((m: any) => m?.id === uid));
      if (inScale) return s.title || s.format || 'Outra Escala';
    }
    return null;
  };

  // Toggle do militar patrulheiro
  const handleTogglePatrolMember = (id: string) => {
    const musician = musicians.find(m => m.id === id);
    if (!musician || !isMusicianAvailable(musician, date)) return;

    // Se é chefe ou motorista, não pode selecionar como patrulheiro
    if (id === serviceChiefId || id === driverId) return;

    if (!selectedPatrolMemberIds.includes(id)) {
      const conflictTitle = findOpConflictTitle(id);
      if (conflictTitle) {
        const allowed = window.confirm(
          `Atenção! ${getMusicianLabel(musician)} já está escalado em "${conflictTitle}" no mesmo horário.\n\nDeseja autorizar e duplicar o nome deste militar nesta escala mesmo assim?`
        );
        if (!allowed) return;
        setAuthorizedDuplicateIds(prev => (prev.includes(id) ? prev : [...prev, id]));
      }
    }

    setSelectedPatrolMemberIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Enviar / Publicar Escala Operacional
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const opmFinal = selectedOpm === 'Outra Unidade...' ? customOpm.trim() : selectedOpm;
    if (!date) {
      setError('Por favor, informe a data da escala operacional.');
      return;
    }
    if (!opmFinal) {
      setError('Por favor, informe a Unidade / OPM apoiada.');
      return;
    }

    // Todos os participantes
    const participantIds = Array.from(new Set([
      ...(serviceChiefId ? [serviceChiefId] : []),
      ...(driverId ? [driverId] : []),
      ...selectedPatrolMemberIds
    ]));

    if (participantIds.length === 0) {
      setError('Por favor, selecione pelo menos um militar para compor a equipe operacional.');
      return;
    }

    // Validar se algum escalado está afastado na data
    for (const pid of participantIds) {
      const m = musicians.find(x => x.id === pid);
      if (m && !isMusicianAvailable(m, date)) {
        const leave = getEffectiveMilitaryLeave(m, date);
        const motivo = leave?.status || 'Afastado';
        setError(`O militar ${getMusicianLabel(m)} está com status "${motivo}" na data ${fmtDate(date)} e não pode ser escalado.`);
        return;
      }
    }

    // Verificar conflito de horário com outras escalas (permite autorizar e duplicar)
    const opConflicts: string[] = [];
    for (const pid of participantIds) {
      if (authorizedDuplicateIds.includes(pid)) continue;
      const conflictTitle = findOpConflictTitle(pid);
      if (conflictTitle) {
        const m = musicians.find(x => x.id === pid);
        opConflicts.push(`- ${m ? getMusicianLabel(m) : 'Militar'} (em "${conflictTitle}")`);
      }
    }
    if (opConflicts.length > 0) {
      const confirmMsg = `Atenção! O(s) usuário(s) já está(ão) escalado(s) em outra escala nessa mesma data e horário:\n\n${opConflicts.join('\n')}\n\nDeseja autorizar e duplicar o(s) nome(s) mesmo assim?`;
      if (!window.confirm(confirmMsg)) {
        return;
      }
    }

    setLoading(true);

    try {
      const chiefObj = musicians.find(m => m.id === serviceChiefId) || null;
      const driverObj = musicians.find(m => m.id === driverId) || null;
      const allMembersObjs = participantIds.map(id => {
        const m = musicians.find(x => x.id === id);
        return {
          id: m.id,
          name: m.name || '',
          war_name: m.war_name || '',
          rank: m.rank || '',
          instrument: m.instrument || 'Operacional',
          role: m.role || 'musician',
          email: m.email || '',
        };
      });

      const batch = writeBatch(db);

      // 1. Gravar Escala Operacional na coleção `scales`
      const scaleRef = doc(collection(db, 'scales'));
      const scaleData = {
        title: `Escala Operacional - ${opmFinal.split(' (')[0]}`,
        date,
        time: startTime,
        endTime,
        durationHours,
        location: locationMission || `Apoio Operacional: ${opmFinal}`,
        uniform,
        classification: 'operacional',
        isOperational: true,
        type: 'operacional',
        format: modality,
        opm: opmFinal,
        viatura: viaturaPrefix.trim(),
        armament,
        notes,
        serviceChief: chiefObj ? {
          id: chiefObj.id,
          name: chiefObj.name || '',
          war_name: chiefObj.war_name || '',
          rank: chiefObj.rank || '',
        } : null,
        driver: driverObj ? {
          id: driverObj.id,
          name: driverObj.name || '',
          war_name: driverObj.war_name || '',
          rank: driverObj.rank || '',
        } : null,
        musicians: allMembersObjs,
        status: 'published',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      batch.set(scaleRef, scaleData);

      // 2. Disparar notificações exclusivas para o efetivo escalado
      participantIds.forEach(userId => {
        const notifRef = doc(collection(db, 'notifications'));
        batch.set(notifRef, {
          userId,
          scaleId: scaleRef.id,
          scaleTitle: `Escala Operacional - ${opmFinal.split(' (')[0]}`,
          scaleDate: date,
          scaleTime: startTime,
          type: 'new_scale',
          isOperational: true,
          message: `Você foi escalado para Serviço Operacional (${modality}) em ${fmtDate(date)} das ${startTime} às ${endTime} no ${opmFinal.split(' (')[0]}.`,
          read: false,
          confirmedAt: null,
          createdAt: serverTimestamp(),
        });
      });

      await batch.commit();
      setSuccess(true);
    } catch (err: any) {
      console.error('Erro ao salvar escala operacional:', err);
      setError('Ocorreu um erro ao salvar a escala operacional. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  // Efetivo filtrado pela busca
  const filteredMusicians = useMemo(() => {
    return musicians.filter(m => {
      const q = searchMember.toLowerCase();
      const name = (m.name || '').toLowerCase();
      const warName = (m.war_name || '').toLowerCase();
      const re = (m.re || '').toLowerCase();
      return name.includes(q) || warName.includes(q) || re.includes(q);
    });
  }, [musicians, searchMember]);

  return (
    <div className="bg-transparent font-sans flex flex-col items-center lg:items-stretch w-full">
      <div className="relative w-full max-w-md lg:max-w-none bg-[#0b101b]/95 backdrop-blur-2xl lg:rounded-3xl border border-white/[0.08] flex flex-col h-full min-h-screen lg:min-h-0 shadow-2xl shadow-black/80 text-white">
        
        {/* Header Superior */}
        <header className="sticky top-0 z-20 bg-[#0b101b]/95 backdrop-blur-md px-4 lg:px-6 py-3.5 flex items-center justify-between border-b border-white/[0.08] lg:rounded-t-3xl">
          <Link href="/admin/swaps">
            <button className="flex items-center justify-center p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-colors text-white">
              <span className="material-symbols-outlined text-[18px]">arrow_back_ios_new</span>
            </button>
          </Link>
          <div className="flex flex-col items-center">
            <h1 className="text-base font-black text-white leading-tight tracking-tight">Painel Gestor</h1>
            <span className="text-[10px] font-black text-blue-400 uppercase tracking-widest mt-0.5 bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 rounded-full">
              Escala Operacional
            </span>
          </div>
          <div className="size-10" />
        </header>

        {/* Quick Nav Oficial do Gestor */}
        <div className="px-4 lg:px-6 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar bg-[#070b12]/90 border-b border-white/[0.08] shrink-0">
          <Link href="/admin/scales/new" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer">
              Nova Escala
            </button>
          </Link>
          <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 border border-blue-400/30 px-4 sm:px-5 text-xs sm:text-sm font-black text-white shadow-lg shadow-blue-900/50 whitespace-nowrap cursor-pointer">
            Nova Escala Operacional
          </button>
          <Link href="/admin/forecasts" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 sm:px-5 text-xs sm:text-sm font-bold text-amber-300 hover:bg-amber-500/20 transition-colors shadow-sm whitespace-nowrap cursor-pointer">
              Previsão de Serviço
            </button>
          </Link>
          <Link href="/admin/swaps" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer">
              Permuta
            </button>
          </Link>
        </div>

        {/* Conteúdo Principal */}
        <main className="flex-1 p-4 lg:p-6 flex flex-col gap-6 pb-24">
          
          {/* Alerta de Sucesso */}
          {success && (
            <motion.div 
              initial={{ opacity: 0, y: -10 }} 
              animate={{ opacity: 1, y: 0 }} 
              className="bg-emerald-500/15 border border-emerald-500/30 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-emerald-800 dark:text-emerald-300 shadow-md"
            >
              <div className="flex items-center gap-3">
                <span className="material-symbols-outlined text-2xl text-emerald-500">check_circle</span>
                <div>
                  <h3 className="font-bold text-sm">Escala Operacional Publicada com Sucesso!</h3>
                  <p className="text-xs opacity-90">O serviço foi cadastrado no calendário e o efetivo foi notificado.</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Link href="/admin/reports">
                  <button type="button" className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-sm">
                    Ver no Relatório
                  </button>
                </Link>
                <button 
                  type="button" 
                  onClick={() => {
                    setSuccess(false);
                    setSelectedPatrolMemberIds([]);
                    setServiceChiefId('');
                    setDriverId('');
                  }} 
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-bold border border-gray-200 dark:border-gray-700 hover:bg-gray-50 transition-all"
                >
                  Cadastrar Outra
                </button>
              </div>
            </motion.div>
          )}

          {/* Alerta de Erro */}
          {error && (
            <div className="bg-red-500/15 border border-red-500/30 p-4 rounded-2xl flex items-center gap-3 text-red-700 dark:text-red-400">
              <span className="material-symbols-outlined text-2xl shrink-0">error</span>
              <p className="text-xs font-semibold">{error}</p>
            </div>
          )}

          {/* Banner Institucional */}
          <div className="bg-gradient-to-r from-blue-900/40 via-indigo-900/20 to-transparent border border-blue-500/20 rounded-2xl p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="size-12 rounded-xl bg-blue-500/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shadow-inner shrink-0">
                <span className="material-symbols-outlined text-[28px]">local_police</span>
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white leading-tight">
                  Cadastro de Escala Operacional
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Serviços operacionais externos, viaturas (RPA), trânsito e apoio a outras Unidades da PMPR.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-6">

            {/* SEÇÃO 1: Dados do Serviço */}
            <div className="bg-[#080d16]/90 rounded-3xl border border-white/[0.08] p-5 sm:p-6 flex flex-col gap-4 shadow-xl shadow-black/50">
              <div className="flex items-center gap-2 border-b border-white/[0.08] pb-3">
                <span className="material-symbols-outlined text-blue-400 text-[20px]">calendar_month</span>
                <h3 className="text-sm font-black uppercase tracking-wider text-white">
                  1. Dados do Serviço & Horário
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Data do Serviço:</span>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={e => setDate(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Horário de Início:</span>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={e => setStartTime(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-300">Término Previsto:</span>
                    <span className="text-[10px] font-black text-blue-300 bg-blue-500/20 border border-blue-500/30 px-2 py-0.5 rounded-full">
                      {durationHours} horas
                    </span>
                  </div>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={e => setEndTime(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </label>
              </div>

              {/* Unidade Apoiada e Modalidade */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Unidade Apoiada (OPM):</span>
                  <select
                    value={selectedOpm}
                    onChange={e => setSelectedOpm(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  >
                    {OPM_OPTIONS.map(opm => (
                      <option key={opm} value={opm} className="bg-[#0b101b] text-white">{opm}</option>
                    ))}
                  </select>
                </label>

                {selectedOpm === 'Outra Unidade...' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-bold text-slate-300">Especifique a Unidade:</span>
                    <input
                      type="text"
                      placeholder="Ex: 1º BPM"
                      value={customOpm}
                      onChange={e => setCustomOpm(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    />
                  </label>
                )}

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Modalidade de Serviço:</span>
                  <select
                    value={modality}
                    onChange={e => setModality(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  >
                    {MODALITY_OPTIONS.map(m => (
                      <option key={m.id} value={m.label} className="bg-[#0b101b] text-white">{m.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Prefixo da Viatura e Uniforme */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Prefixo da Viatura (se aplicável):</span>
                  <input
                    type="text"
                    placeholder="Ex: VTR-14205"
                    value={viaturaPrefix}
                    onChange={e => setViaturaPrefix(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 placeholder-slate-500 transition-all"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Uniforme Regulamentar:</span>
                  <input
                    type="text"
                    value={uniform}
                    onChange={e => setUniform(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </label>
              </div>

              {/* Armamento e Missão */}
              <div className="flex flex-col gap-3 mt-1">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Armamento & Equipamentos:</span>
                  <input
                    type="text"
                    value={armament}
                    onChange={e => setArmament(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">Ponto de Apresentação / Missão:</span>
                  <textarea
                    rows={2}
                    placeholder="Ex: Sede do 12º BPM - Apoio na Operação Presença na região central e patrulhamento de comércio."
                    value={locationMission}
                    onChange={e => setLocationMission(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white p-3.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 placeholder-slate-500 transition-all resize-none"
                  />
                </label>
              </div>
            </div>

            {/* SEÇÃO 2: Composição da Equipe Operacional */}
            <div className="bg-[#080d16]/90 rounded-3xl border border-white/[0.08] p-5 sm:p-6 flex flex-col gap-4 shadow-xl shadow-black/50">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-blue-400 text-[20px]">groups</span>
                  <h3 className="text-sm font-black uppercase tracking-wider text-white">
                    2. Composição da Guarnição
                  </h3>
                </div>
                <span className="text-[11px] font-bold text-slate-400">
                  Data Alvo: <span className="text-blue-400 font-bold">{fmtDate(date)}</span>
                </span>
              </div>

              {/* Comandante da Equipe e Motorista */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">
                    Comandante da Equipe / Encarregado:
                  </span>
                  <select
                    value={serviceChiefId}
                    onChange={e => setServiceChiefId(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all font-medium"
                  >
                    <option value="" className="bg-[#0b101b] text-white">— Selecione o Comandante —</option>
                    {musicians.map(m => {
                      const available = isMusicianAvailable(m, date);
                      const leave = !available ? getEffectiveMilitaryLeave(m, date) : null;
                      return (
                        <option 
                          key={m.id} 
                          value={m.id} 
                          disabled={!available}
                          className="bg-[#0b101b] text-white"
                        >
                          {available ? getMusicianLabel(m) : `🔒 ${getMusicianLabel(m)} (${leave?.status || 'Afastado'})`}
                        </option>
                      );
                    })}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-slate-300">
                    Motorista / Condutor de Viatura:
                  </span>
                  <select
                    value={driverId}
                    onChange={e => setDriverId(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] text-white px-3.5 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all font-medium"
                  >
                    <option value="" className="bg-[#0b101b] text-white">— Selecione o Motorista —</option>
                    {musicians.map(m => {
                      const available = isMusicianAvailable(m, date);
                      const leave = !available ? getEffectiveMilitaryLeave(m, date) : null;
                      return (
                        <option 
                          key={m.id} 
                          value={m.id} 
                          disabled={!available || m.id === serviceChiefId}
                          className="bg-[#0b101b] text-white"
                        >
                          {available ? getMusicianLabel(m) : `🔒 ${getMusicianLabel(m)} (${leave?.status || 'Afastado'})`}
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>

              {/* Patrulheiros / Integrantes */}
              <div className="flex flex-col gap-2.5 mt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300">
                    Patrulheiros / Componentes da Equipe:
                  </span>
                  <span className="text-[11px] font-black text-blue-400 bg-blue-500/20 px-2 py-0.5 rounded-full border border-blue-500/30">
                    {selectedPatrolMemberIds.length} selecionado(s)
                  </span>
                </div>

                {/* Campo de Busca Rápida */}
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-2.5 text-slate-400 text-[18px]">search</span>
                  <input
                    type="text"
                    placeholder="Filtrar militar por nome de guerra ou RE..."
                    value={searchMember}
                    onChange={e => setSearchMember(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-white/[0.03] pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </div>

                {/* Lista de Seleção de Militares */}
                <div className="max-h-72 overflow-y-auto no-scrollbar rounded-2xl border border-white/[0.08] divide-y divide-white/[0.04] bg-white/[0.02] p-1.5 shadow-inner">
                  {filteredMusicians.map(m => {
                    const isChief = m.id === serviceChiefId;
                    const isDriver = m.id === driverId;
                    const available = isMusicianAvailable(m, date);
                    const leave = !available ? getEffectiveMilitaryLeave(m, date) : null;
                    const isSelected = selectedPatrolMemberIds.includes(m.id);
                    const isDisabled = !available || isChief || isDriver;

                    return (
                      <div
                        key={m.id}
                        onClick={() => !isDisabled && handleTogglePatrolMember(m.id)}
                        className={`flex items-center justify-between p-2.5 rounded-xl transition-all ${
                          isDisabled
                            ? 'opacity-40 cursor-not-allowed bg-transparent'
                            : isSelected
                            ? 'bg-blue-600/20 border border-blue-500/40 cursor-pointer shadow-sm'
                            : 'hover:bg-white/[0.04] cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            disabled={isDisabled}
                            checked={isSelected}
                            onChange={() => {}}
                            className="size-4 rounded text-blue-600 border-gray-600 pointer-events-none"
                          />
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-bold text-white truncate">
                              {getMusicianLabel(m)}
                            </span>
                            <span className="text-[10px] text-slate-400 truncate">
                              {m.re ? `RE ${m.re}` : 'Efetivo'} • {m.instrument || 'Banda'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isChief ? (
                            <span className="text-[10px] font-black text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded-full border border-amber-500/30">
                              Comandante
                            </span>
                          ) : isDriver ? (
                            <span className="text-[10px] font-black text-indigo-300 bg-indigo-500/20 px-2 py-0.5 rounded-full border border-indigo-500/30">
                              Motorista
                            </span>
                          ) : !available ? (
                            <span className="text-[10px] font-bold text-rose-400 bg-rose-500/15 px-2 py-0.5 rounded-full border border-rose-500/30 flex items-center gap-1">
                              <span className="material-symbols-outlined text-[12px]">lock</span>
                              {leave?.status || 'Afastado'}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-500/30">
                              Disponível
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Botões de Ação */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
              <Link href="/admin/swaps" className="w-full sm:w-auto">
                <button
                  type="button"
                  className="w-full sm:w-auto px-5 py-3 rounded-xl border border-white/[0.08] text-slate-300 hover:text-white font-bold text-sm hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
              </Link>

              <button
                type="submit"
                disabled={loading}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-sm shadow-lg shadow-blue-900/50 border border-blue-400/30 transition-all flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <div className="animate-spin rounded-full size-5 border-2 border-white border-t-transparent" />
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[20px]">send</span>
                    <span>Salvar e Publicar Escala Operacional</span>
                  </>
                )}
              </button>
            </div>

          </form>
        </main>
      </div>
    </div>
  );
}
