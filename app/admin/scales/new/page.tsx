'use client';

import Link from 'next/link';
import { motion } from 'motion/react';
import { useEffect, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { collection, addDoc, serverTimestamp, query, orderBy, limit, getDocs, writeBatch, doc, getDoc, where, deleteDoc, updateDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { db, auth } from '@/lib/firebase';
import { isMusicianAvailable } from '@/lib/military-status';
import AvailabilityBoard, { buildRange, findConflict, type Occupation } from '@/components/scales/availability-board';
import PopoutWindow, { openPopoutWindow } from '@/components/scales/popout-window';
import { sortByRankThenName } from '@/lib/sort-military';
import { generateDailyScalesPDF, viewDailyScalesPDF } from '@/lib/pdf-generator';
import { getWhatsAppBroadcastUrl, buildScaleWhatsAppMessage } from '@/lib/whatsapp';
import { fmtDate } from '@/lib/format-date';
import { areScalesSameScheduleOrOverlapping, isExpedienteScale } from '@/lib/notification-dedup';
import { MilitaryStatusBadge } from '@/components/ui/military-status-badge';

export default function AdminNewScalePage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [createdScales, setCreatedScales] = useState<any[]>([]);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentScales, setRecentScales] = useState<any[]>([]);
  const [musicians, setMusicians] = useState<any[]>([]);
  const [user, setUser] = useState<any>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // 1. Shared Date & Classification
  const [sharedDate, setSharedDate] = useState('');
  const [sharedClassification, setSharedClassification] = useState('completa');
  const [signerSelection, setSignerSelection] = useState<string>('');
  const [originForecast, setOriginForecast] = useState<any>(null);

  // Carregar dados de previsão caso a página seja aberta via ?forecastId=...
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const forecastId = params.get('forecastId');
    if (!forecastId) return;

    const loadForecast = async () => {
      try {
        const snap = await getDoc(doc(db, 'scales', forecastId));
        if (snap.exists()) {
          const data = snap.data();
          setOriginForecast({ id: snap.id, ...data });
          if (data.date) setSharedDate(data.date);
          
          const protocolNote = data.protocolNumber ? `Protocolo: ${data.protocolNumber}` : '';
          const formationNote = data.musicalFormation ? `Formação: ${data.musicalFormation}` : '';
          const fullNotes = [protocolNote, formationNote, data.notes].filter(Boolean).join(' • ');

          setExtraServices([{
            id: Math.random().toString(36).substring(2, 9),
            title: data.title || '',
            musicalFormation: data.musicalFormation || data.formation || '',
            departureTime: data.departureTime || '',
            startTime: data.startTime || '',
            endTime: data.endTime || '',
            returnTime: data.returnTime || '',
            location: data.location || '',
            uniform: data.uniform || 'Especial A1-A / A1-B',
            customUniform: '',
            format: data.format || 'Formatura Militar',
            customFormat: '',
            serviceChief: '',
            repertoire: fullNotes,
            tripDetails: data.tripDetails || {
              departureFromCuritiba: data.departureTime || '',
              arrivalAtDestination: '',
              destinations: [
                {
                  id: '1',
                  city: data.location || '',
                  location: '',
                  serviceTitle: '',
                  startTime: data.startTime || '',
                  endTime: data.endTime || ''
                }
              ],
              returnToCuritiba: data.returnTime || ''
            },
            selectedMusicians: []
          }]);
        }
      } catch (err) {
        console.error("Erro ao carregar dados da previsão de serviço:", err);
      }
    };
    loadForecast();
  }, []);

  // Opções para o responsável por assinar a escala em PDF
  const signerOptions = useMemo(() => {
    const list: { key: string; value: string; label: string }[] = [];

    // Comandante da Banda de Música
    const commanders = musicians.filter(m => {
      const inst = (m.instrument || '').toLowerCase();
      const role = (m.role || '').toLowerCase();
      return (inst.includes('comandante') && !inst.includes('sub')) || role === 'comandante';
    });

    // Subcomandante da Banda
    const subcommanders = musicians.filter(m => {
      const inst = (m.instrument || '').toLowerCase();
      const role = (m.role || '').toLowerCase();
      return inst.includes('subcomandante') || inst.includes('regente') || role === 'subcomandante';
    });

    // Adiciona comandantes com título "Maestro Chefe da Banda de Música da PMPR"
    commanders.forEach(m => {
      const name = m.name || m.war_name || '';
      const rank = m.rank ? `${m.rank} ` : '';
      list.push({
        key: `cmd_${m.id}`,
        value: `${m.id}|Maestro Chefe da Banda de Música da PMPR`,
        label: `${rank}${name} — Maestro Chefe da Banda de Música da PMPR`
      });
    });

    // Adiciona subcomandantes com título "Regente Resp. pelo Cmd da Banda de Música da PMPR"
    subcommanders.forEach(m => {
      const name = m.name || m.war_name || '';
      const rank = m.rank ? `${m.rank} ` : '';
      list.push({
        key: `sub_${m.id}`,
        value: `${m.id}|Regente Resp. pelo Cmd da Banda de Música da PMPR`,
        label: `${rank}${name} — Regente Resp. pelo Cmd da Banda de Música da PMPR`
      });
    });

    // Fallback: se não houver militares cadastrados com essas funções exatas, permitir escolher qualquer um com esses títulos
    if (commanders.length === 0 || subcommanders.length === 0) {
      musicians.forEach(m => {
        const name = m.name || m.war_name || '';
        const rank = m.rank ? `${m.rank} ` : '';
        if (commanders.length === 0) {
          list.push({
            key: `cmd_fallback_${m.id}`,
            value: `${m.id}|Maestro Chefe da Banda de Música da PMPR`,
            label: `${rank}${name} — Maestro Chefe da Banda de Música da PMPR`
          });
        }
        if (subcommanders.length === 0) {
          list.push({
            key: `sub_fallback_${m.id}`,
            value: `${m.id}|Regente Resp. pelo Cmd da Banda de Música da PMPR`,
            label: `${rank}${name} — Regente Resp. pelo Cmd da Banda de Música da PMPR`
          });
        }
      });
    }

    return list;
  }, [musicians]);

  useEffect(() => {
    if (!signerSelection && signerOptions.length > 0) {
      setSignerSelection(signerOptions[0].value);
    }
  }, [signerOptions, signerSelection]);

  // 2. Expediente Administrativo (Block 1)
  const [includeExpediente, setIncludeExpediente] = useState(true);
  const [showExpediente, setShowExpediente] = useState(true);
  const [expediente, setExpediente] = useState({
    title: 'Rotina Administrativa', // Hidden but useful for doc
    referencia: '',
    regenteMaestro: '',
    regente: '',
    arquivo: '',
    sargenteacao: '',
    p4FinancasTransporte: '',
    administrativo: [] as string[],
    obra: [] as string[],
    permanencia: [] as string[],
    startTime: '',
    endTime: '',
    format: 'Expediente Administrativo'
  });

  // 3. Extra Services (Dynamic Blocks)
  const defaultTrip = () => ({
    departureFromCuritiba: '',
    arrivalAtDestination: '',
    destinations: [
      {
        id: Math.random().toString(36).substring(2, 9),
        city: '',
        location: '',
        serviceTitle: '',
        startTime: '',
        endTime: ''
      }
    ],
    returnToCuritiba: ''
  });

  const [extraServices, setExtraServices] = useState<any[]>([]);

  const addExtraService = () => {
    setExtraServices(prev => [...prev, {
      id: Math.random().toString(36).substring(2, 9),
      title: '',
      musicalFormation: '',
      departureTime: '',
      startTime: '',
      endTime: '',
      returnTime: '',
      location: '',
      uniform: 'Especial A1-A / A1-B',
      customUniform: '',
      format: 'Formatura Militar',
      customFormat: '',
      serviceChief: '',
      repertoire: '',
      tripDetails: defaultTrip(),
      selectedMusicians: [] as string[]
    }]);
  };

  const removeExtraService = (id: string) => {
    setExtraServices(prev => prev.filter(s => s.id !== id));
  };

  const updateExtraService = (id: string, field: string, value: any) => {
    if (field === 'serviceChief' && value) {
      if (blockIfConflict(`svc:${id}`, value)) return;
    }
    setExtraServices(prev => prev.map(s => s.id === id ? { ...s, [field]: value } : s));
  };

  const updateTripDetails = (serviceId: string, field: string, value: any) => {
    setExtraServices(prev => prev.map(s => {
      if (s.id !== serviceId) return s;
      const currentTrip = s.tripDetails || defaultTrip();
      return {
        ...s,
        tripDetails: {
          ...currentTrip,
          [field]: value
        }
      };
    }));
  };

  const addDestination = (serviceId: string) => {
    setExtraServices(prev => prev.map(s => {
      if (s.id !== serviceId) return s;
      const currentTrip = s.tripDetails || defaultTrip();
      return {
        ...s,
        tripDetails: {
          ...currentTrip,
          destinations: [
            ...(currentTrip.destinations || []),
            {
              id: Math.random().toString(36).substring(2, 9),
              city: '',
              location: '',
              serviceTitle: '',
              startTime: '',
              endTime: ''
            }
          ]
        }
      };
    }));
  };

  const removeDestination = (serviceId: string, destIndex: number) => {
    setExtraServices(prev => prev.map(s => {
      if (s.id !== serviceId) return s;
      const currentTrip = s.tripDetails || defaultTrip();
      const currentDests = currentTrip.destinations || [];
      if (currentDests.length <= 1) return s;
      return {
        ...s,
        tripDetails: {
          ...currentTrip,
          destinations: currentDests.filter((_: any, idx: number) => idx !== destIndex)
        }
      };
    }));
  };

  const updateDestination = (serviceId: string, destIndex: number, field: string, value: any) => {
    setExtraServices(prev => prev.map(s => {
      if (s.id !== serviceId) return s;
      const currentTrip = s.tripDetails || defaultTrip();
      const currentDests = [...(currentTrip.destinations || [])];
      if (!currentDests[destIndex]) return s;
      currentDests[destIndex] = {
        ...currentDests[destIndex],
        [field]: value
      };
      return {
        ...s,
        tripDetails: {
          ...currentTrip,
          destinations: currentDests
        }
      };
    }));
  };

  const toggleMulti = (field: 'administrativo' | 'permanencia' | 'obra', id: string) => {
    const m = musicians.find(x => x.id === id);
    if (m && !isMusicianAvailable(m, sharedDate)) return;
    if (!expediente[field].includes(id) && blockIfConflict(`exp:${field}`, id)) return;
    setExpediente(prev => ({
      ...prev,
      [field]: prev[field].includes(id)
        ? prev[field].filter((x: string) => x !== id)
        : [...prev[field], id]
    }));
  };

  const getMusicianLabel = (id: string) => {
    const m = musicians.find(x => x.id === id);
    if (!m) return id;
    return m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name || id;
  };

  // ── Quadro de Escalação: ocupações por horário (evita o mesmo nome 2x no mesmo horário) ──
  const [viewMode, setViewMode] = useState<'form' | 'board'>('form');
  const [boardWin, setBoardWin] = useState<Window | null>(null);
  const boardPopout = !!boardWin;

  // Fecha a janela do quadro ao sair/recarregar a tela principal
  useEffect(() => {
    if (!boardWin) return;
    const close = () => boardWin.close();
    window.addEventListener('beforeunload', close);
    return () => { window.removeEventListener('beforeunload', close); close(); };
  }, [boardWin]);

  // No computador (tela larga) abre o quadro em outra janela; no celular troca de aba
  const handleTabClick = (mode: 'form' | 'board') => {
    if (mode === 'board' && window.innerWidth >= 1024) {
      if (boardWin && !boardWin.closed) { boardWin.focus(); return; }
      const win = openPopoutWindow();
      if (!win) {
        alert('O navegador bloqueou a nova janela. Permita pop-ups para este site e tente novamente.');
        setViewMode('board');
        return;
      }
      setViewMode('form');
      setBoardWin(win);
      return;
    }
    setViewMode(mode);
  };

  // Escalas já publicadas na mesma data (para alertar conflito de horário em tempo real)
  const [existingDateScales, setExistingDateScales] = useState<any[]>([]);
  // IDs de militares cuja duplicação em outro horário conflitante já foi autorizada pelo gestor
  const [authorizedDuplicateIds, setAuthorizedDuplicateIds] = useState<string[]>([]);

  useEffect(() => {
    setAuthorizedDuplicateIds([]);
    if (!sharedDate) {
      setExistingDateScales([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const q = query(collection(db, "scales"), where("date", "==", sharedDate));
        const snap = await getDocs(q);
        if (cancelled) return;
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter((d: any) => !d.isForecast && d.classification !== 'folga');
        setExistingDateScales(list);
      } catch (err) {
        console.warn("Erro ao consultar escalas existentes na data:", err);
      }
    })();
    return () => { cancelled = true; };
  }, [sharedDate]);

  const occupations = useMemo<Occupation[]>(() => {
    const list: Occupation[] = [];
    if (includeExpediente) {
      const r = buildRange(expediente.startTime, expediente.endTime);
      (['administrativo', 'obra', 'permanencia'] as const).forEach(g => list.push({
        key: `exp:${g}`, label: g.charAt(0).toUpperCase() + g.slice(1), ...r, ids: expediente[g], assignable: true,
      }));
      (['regenteMaestro', 'regente', 'arquivo', 'sargenteacao', 'p4FinancasTransporte'] as const).forEach(f => {
        const id = (expediente as any)[f];
        if (id) list.push({ key: `exp-role:${f}`, label: 'Expediente Administrativo', ...r, ids: [id], assignable: false });
      });
    }
    extraServices.forEach((s, i) => {
      const r = buildRange(s.departureTime || s.startTime, s.returnTime || s.endTime);
      const label = s.title?.trim() || `Serviço Extra ${i + 1}`;
      list.push({ key: `svc:${s.id}`, label, ...r, ids: s.selectedMusicians, assignable: true });
      if (s.serviceChief) list.push({ key: `svc-chief:${s.id}`, label: `${label} (Chefe)`, ...r, ids: [s.serviceChief], assignable: false });
    });
    // Escalas já publicadas no banco para esta mesma data
    existingDateScales.forEach((s: any) => {
      const ids = new Set<string>();
      if (s.serviceChief?.id) ids.add(s.serviceChief.id);
      if (s.driver?.id) ids.add(s.driver.id);
      if (Array.isArray(s.musicians)) s.musicians.forEach((m: any) => { const mid = typeof m === 'object' ? m?.id : m; if (mid) ids.add(mid); });
      if (s.expediente) {
        [s.expediente.regenteMaestroId, s.expediente.regenteId, s.expediente.arquivoId, s.expediente.sargenteacaoId, s.expediente.p4FinancasTransporteId]
          .forEach(id => { if (id) ids.add(id); });
        s.expediente.administrativo?.forEach((m: any) => { if (m?.id) ids.add(m.id); });
        s.expediente.obra?.forEach((m: any) => { if (m?.id) ids.add(m.id); });
        s.expediente.permanencia?.forEach((m: any) => { if (m?.id) ids.add(m.id); });
      }
      if (ids.size === 0) return;
      const r = buildRange(s.departureTime || s.startTime || s.time, s.returnTime || s.endTime);
      list.push({
        key: `db:${s.id}`,
        label: s.title || s.format || 'Outra Escala',
        ...r,
        ids: Array.from(ids),
        assignable: false,
      });
    });
    return list;
  }, [includeExpediente, expediente, extraServices, existingDateScales]);

  const blockIfConflict = (targetKey: string, musicianId: string) => {
    const c = findConflict(occupations, targetKey, musicianId);
    if (c) {
      const name = getMusicianLabel(musicianId);
      const allowed = window.confirm(
        `Atenção! ${name} já está escalado em "${c.label}" no mesmo horário.\n\nDeseja autorizar e duplicar o nome deste militar nesta escala mesmo assim?`
      );
      if (allowed) {
        setError(null);
        setAuthorizedDuplicateIds(prev => (prev.includes(musicianId) ? prev : [...prev, musicianId]));
        return false; // Gestor autorizou: ignora o bloqueio e permite duplicar
      }
      return true;
    }
    return false;
  };

  const handleBoardAssign = (targetKey: string, musicianId: string) => {
    setError(null);
    if (targetKey.startsWith('exp:')) toggleMulti(targetKey.slice(4) as any, musicianId);
    else if (targetKey.startsWith('svc:')) handleMusicianToggle(targetKey.slice(4), musicianId);
  };

  const handleBoardUnassign = (targetKey: string, musicianId: string) => {
    if (targetKey.startsWith('exp:')) {
      const g = targetKey.slice(4) as 'administrativo' | 'obra' | 'permanencia';
      setExpediente(prev => ({ ...prev, [g]: prev[g].filter((x: string) => x !== musicianId) }));
    } else if (targetKey.startsWith('svc:')) {
      const sid = targetKey.slice(4);
      setExtraServices(prev => prev.map(s => s.id === sid ? { ...s, selectedMusicians: s.selectedMusicians.filter((x: string) => x !== musicianId) } : s));
    }
  };

  // Conjunto de todas as funções de Comando/Administração
  const ADMIN_INSTRUMENTS = [
    'comandante da banda de música',
    'subcomandante da banda de música',
    'aux. p1/sargenteante',
    'auxiliar p/3',
    'auxiliar p/4',
    'auxiliar p/5',
    'administrativo',
    'comando',
    'regente',
  ];

  const isAdminFunction = (m: any) =>
    ADMIN_INSTRUMENTS.includes((m.instrument || '').toLowerCase());

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        // Verificar role do administrador
        try {
          const profileSnap = await getDoc(doc(db, 'profiles', currentUser.uid));
          if (profileSnap.exists()) {
            const role = (profileSnap.data().role || 'musician').toLowerCase();
            const isAuthorized = role === 'admin' || role === 'master' || role === 'manager' || currentUser.email === 'heliomardejesus87@gmail.com';
            if (!isAuthorized) {
              router.replace('/dashboard');
              return;
            }
            setUserRole(role);
          } else {
            router.replace('/dashboard');
            return;
          }
        } catch (err) {
          console.error("Erro ao verificar permissões:", err);
          router.replace('/dashboard');
          return;
        }
      } else {
        router.push('/login');
      }
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, [router]);

  useEffect(() => {
    // Apenas busca dados se o usuário estiver autenticado e o papel verificado
    if (!user || !userRole) return;

    const fetchRecentScales = async () => {
      try {
        const q = query(collection(db, "scales"), orderBy("createdAt", "desc"), limit(5));
        const querySnapshot = await getDocs(q);
        const scales = querySnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setRecentScales(scales);
      } catch (err: any) {
        console.error("Erro ao buscar escalas recentes:", err);
        // Não lançamos erro aqui para não quebrar a UI, apenas logamos
      }
    };

    const fetchMusicians = async () => {
      try {
        const q = query(collection(db, "profiles"), orderBy("name", "asc"));
        const querySnapshot = await getDocs(q);
        const docs = querySnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        })).sort(sortByRankThenName);
        setMusicians(docs);
      } catch (err: any) {
        console.error("Erro ao buscar músicos:", err);
        setError("Erro ao carregar lista de músicos. Verifique suas permissões.");
      }
    };

    fetchRecentScales();
    fetchMusicians();
  }, [user, userRole]);

  const applySuggestion = (serviceId: string, suggestedMusicians: any[]) => {
    if (!suggestedMusicians) return;
    const ids = suggestedMusicians.map(m => m.id);
    const service = extraServices.find(s => s.id === serviceId);
    if (!service) return;

    const isAlreadyApplied = ids.length === service.selectedMusicians.length && 
                             ids.every(id => service.selectedMusicians.includes(id));

    updateExtraService(serviceId, 'selectedMusicians', isAlreadyApplied ? [] : ids);
  };

  const handleMusicianToggle = (serviceId: string, musicianId: string) => {
    const musician = musicians.find(m => m.id === musicianId);
    if (musician && !isMusicianAvailable(musician, sharedDate)) return;

    const service = extraServices.find(s => s.id === serviceId);
    if (!service) return;

    if (musicianId === service.serviceChief) return;
    if (!service.selectedMusicians.includes(musicianId) && blockIfConflict(`svc:${serviceId}`, musicianId)) return;

    const newList = service.selectedMusicians.includes(musicianId)
      ? service.selectedMusicians.filter((id: string) => id !== musicianId)
      : [...service.selectedMusicians, musicianId];

    updateExtraService(serviceId, 'selectedMusicians', newList);
  };

  const handleCreateScale = async (onlyExpediente = false) => {
    if (!sharedDate) {
      setError("Selecione a data da escala.");
      return;
    }
    
    if (sharedClassification === 'folga') {
      setLoading(true);
      setError(null);
      try {
        const currentUser = user || auth.currentUser;
        let adminName = 'Admin';
        if (currentUser) {
          const adminSnap = await getDoc(doc(db, 'profiles', currentUser.uid));
          const adminData = adminSnap.data();
          adminName = adminData?.war_name || adminData?.name || currentUser.email || 'Admin';
          
          const role = adminData?.role || 'musician';
          const allowedRoles = ['admin', 'manager', 'master'];
          const isHeliomar = currentUser.email === 'heliomardejesus87@gmail.com';
          
          if (!isHeliomar && !allowedRoles.includes(role.toLowerCase())) {
            throw new Error("Você não tem permissão para publicar escalas. Contate o administrador master.");
          }
        } else {
          throw new Error("Usuário não autenticado. Faça login novamente.");
        }

        const scaleRef = await addDoc(collection(db, "scales"), {
          title: 'FOLGA',
          date: sharedDate,
          format: 'Folga',
          classification: 'folga',
          musicians: [],
          status: 'published',
          createdAt: serverTimestamp()
        });

        if (currentUser) {
          await addDoc(collection(db, "audit_logs"), {
            userId: currentUser.uid,
            userName: adminName,
            action: 'create',
            entityId: scaleRef.id,
            entityTitle: 'FOLGA',
            timestamp: serverTimestamp()
          });
        }

        setSuccess(true);
        setTimeout(() => router.push('/dashboard'), 2000);
      } catch (err: any) {
        console.error(err);
        setError(err.message || "Erro ao publicar. Tente novamente.");
        setLoading(false);
      }
      return;
    }

    if (!onlyExpediente && !includeExpediente && extraServices.length === 0) {
      setError("Adicione ao menos um Expediente Administrativo ou um Serviço Extra.");
      return;
    }

    // Validação básica do Expediente (apenas se não for provisória)
    if (sharedClassification !== 'provisoria') {
      if (includeExpediente) {
        if (!expediente.startTime || !expediente.endTime) {
          setError("Preencha os horários do Expediente Administrativo.");
          return;
        }
      } else if (onlyExpediente) {
        setError("Você desativou a rotina administrativa.");
        return;
      }
    }

    setLoading(true);
    setError(null);

    try {
      const currentUser = user || auth.currentUser;
      let adminName = 'Admin';
      if (currentUser) {
        // Se o profile já estiver carregado no state, usamos ele pra poupar uma requisição
        const adminSnap = await getDoc(doc(db, 'profiles', currentUser.uid));
        const adminData = adminSnap.data();
        adminName = adminData?.war_name || adminData?.name || currentUser.email || 'Admin';
        
        // Verificação extra de segurança no cliente antes de tentar o write
        const role = adminData?.role || 'musician';
        const allowedRoles = ['admin', 'manager', 'master'];
        const isHeliomar = currentUser.email === 'heliomardejesus87@gmail.com';
        
        if (!isHeliomar && !allowedRoles.includes(role.toLowerCase())) {
          throw new Error("Você não tem permissão para publicar escalas. Contate o administrador master.");
        }
      } else {
        throw new Error("Usuário não autenticado. Faça login novamente.");
      }

      // 1. Montar lista de documentos a serem criados
      const docsToCreate = [];

      // Dados do responsável pela assinatura (PDF)
      let signerData: any = null;
      if (signerSelection) {
        const [signerId, signerTitle] = signerSelection.split('|');
        const signerMusician = musicians.find(m => m.id === signerId);
        if (signerMusician) {
          signerData = {
            id: signerMusician.id,
            name: signerMusician.name || '',
            war_name: signerMusician.war_name || '',
            rank: signerMusician.rank || '',
            title: signerTitle
          };
        }
      }

      // Adicionamos o Expediente apenas se incluído
      if (includeExpediente) {
        docsToCreate.push({
          title: expediente.title,
          date: sharedDate,
          startTime: expediente.startTime,
          endTime: expediente.endTime,
          format: expediente.format,
          referencia: expediente.referencia,
          signer: signerData,
          expediente: {
            referencia: expediente.referencia,
            regenteMaestro: expediente.regenteMaestro ? getMusicianLabel(expediente.regenteMaestro) : '',
            regenteMaestroId: expediente.regenteMaestro || null,
            regente: expediente.regente ? getMusicianLabel(expediente.regente) : '',
            regenteId: expediente.regente || null,
            arquivo: expediente.arquivo ? getMusicianLabel(expediente.arquivo) : '',
            arquivoId: expediente.arquivo || null,
            sargenteacao: expediente.sargenteacao ? getMusicianLabel(expediente.sargenteacao) : '',
            sargenteacaoId: expediente.sargenteacao || null,
            p4FinancasTransporte: expediente.p4FinancasTransporte ? getMusicianLabel(expediente.p4FinancasTransporte) : '',
            p4FinancasTransporteId: expediente.p4FinancasTransporte || null,
            administrativo: expediente.administrativo.map(id => ({ id, label: getMusicianLabel(id) })),
            obra: expediente.obra.map(id => ({ id, label: getMusicianLabel(id) })),
            permanencia: expediente.permanencia.map(id => ({ id, label: getMusicianLabel(id) }))
          },
          musicians: [], // Geralmente expediente não tem lista de músicos fixa aqui, mas as funções
          classification: sharedClassification,
          status: 'published'
        });
      }

      // Se não for "somente expediente", adicionamos os extras
      if (!onlyExpediente) {
        for (const s of extraServices) {
          const isViagem = s.format === 'Viagem';
          const trip = isViagem ? s.tripDetails : null;

          const depTime = isViagem ? (trip?.departureFromCuritiba || s.departureTime) : s.departureTime;
          const sTime = isViagem ? (trip?.destinations?.[0]?.startTime || trip?.arrivalAtDestination || depTime || s.startTime) : s.startTime;
          const eTime = isViagem ? (trip?.destinations?.[trip.destinations.length - 1]?.endTime || s.endTime || trip?.returnToCuritiba) : s.endTime;
          const retTime = isViagem ? (trip?.returnToCuritiba || s.returnTime) : s.returnTime;
          const loc = isViagem && trip?.destinations?.length
            ? trip.destinations.map((d: any) => [d.city, d.location].filter(Boolean).join(' - ')).filter(Boolean).join(' | ') || s.location
            : s.location;

          if (sharedClassification !== 'provisoria') {
            if (!s.title || (!sTime && !depTime)) {
              throw new Error(`Preencha o título e o início ou horário da escala: ${s.title || s.id}`);
            }
          }
          const chiefData = s.serviceChief ? musicians.find(m => m.id === s.serviceChief) : null;
          const musiciansData = musicians.filter(m => s.selectedMusicians.includes(m.id));

          docsToCreate.push({
            title: s.title,
            date: sharedDate,
            departureTime: depTime || '',
            startTime: sTime || '',
            endTime: eTime || '',
            returnTime: retTime || '',
            location: loc || '',
            uniform: s.uniform === 'Outros' ? s.customUniform : s.uniform,
            format: s.format === 'Outros' ? s.customFormat : s.format,
            musicalFormation: s.musicalFormation || '',
            tripDetails: trip || null,
            serviceChief: chiefData ? { id: chiefData.id, name: chiefData.name, war_name: chiefData.war_name || '', rank: chiefData.rank || '' } : null,
            repertoire: s.repertoire || '',
            musicians: musiciansData,
            signer: signerData,
            classification: sharedClassification,
            status: 'published'
          });
        }
      }

      // 1.5 Verificar conflitos de horário
      const schedules: { uid: string, title: string, startTime: string, endTime: string }[] = [];
      const existingScalesQ = query(collection(db, "scales"), where("date", "==", sharedDate));
      const existingSnap = await getDocs(existingScalesQ);
      existingSnap.forEach(docSnap => {
        const d = docSnap.data();
        if (d.isForecast || d.classification === 'folga') return;
        const sTime = d.departureTime || d.startTime || d.time || '';
        const eTime = d.returnTime || d.endTime || '';
        if (!sTime) return;
        const addUid = (uid: string | null | undefined) => { if (uid) schedules.push({ uid, title: d.title || d.format || 'Serviço', startTime: sTime, endTime: eTime }); };
        
        if (d.serviceChief?.id) addUid(d.serviceChief.id);
        if (d.driver?.id) addUid(d.driver.id);
        if (d.musicians) d.musicians.forEach((m: any) => addUid(m.id));
        if (d.expediente) {
          addUid(d.expediente.regenteMaestroId);
          addUid(d.expediente.regenteId);
          addUid(d.expediente.arquivoId);
          addUid(d.expediente.sargenteacaoId);
          addUid(d.expediente.p4FinancasTransporteId);
          d.expediente.administrativo?.forEach((m: any) => addUid(m.id));
          d.expediente.obra?.forEach((m: any) => addUid(m.id));
          d.expediente.permanencia?.forEach((m: any) => addUid(m.id));
        }
      });

      const newSchedules: { uid: string, title: string, startTime: string, endTime: string }[] = [];
      for (const d of docsToCreate) {
        const sTime = d.departureTime || d.startTime || '';
        const eTime = d.returnTime || d.endTime || '';
        if (!sTime) continue;
        const addUid = (uid: string | null | undefined) => { if (uid) newSchedules.push({ uid, title: d.title || d.format || 'Serviço', startTime: sTime, endTime: eTime }); };
        
        if (d.serviceChief?.id) addUid(d.serviceChief.id);
        if (d.musicians) d.musicians.forEach((m: any) => addUid(m.id));
        if (d.expediente) {
          addUid(d.expediente.regenteMaestroId);
          addUid(d.expediente.regenteId);
          addUid(d.expediente.arquivoId);
          addUid(d.expediente.sargenteacaoId);
          addUid(d.expediente.p4FinancasTransporteId);
          d.expediente.administrativo?.forEach((m: any) => addUid(m.id));
          d.expediente.obra?.forEach((m: any) => addUid(m.id));
          d.expediente.permanencia?.forEach((m: any) => addUid(m.id));
        }
      }

      const timesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string) => {
        if (aStart === bStart) return true;
        const rA = buildRange(aStart, aEnd);
        const rB = buildRange(bStart, bEnd);
        if (rA.start === null || rB.start === null) return false;
        const endA = rA.end ?? rA.start + 1;
        const endB = rB.end ?? rB.start + 1;
        return rA.start < endB && rB.start < endA;
      };

      const conflicts: string[] = [];
      for (const newSched of newSchedules) {
        if (authorizedDuplicateIds.includes(newSched.uid)) continue;
        const existingConflict = schedules.find(
          s => s.uid === newSched.uid && timesOverlap(s.startTime, s.endTime, newSched.startTime, newSched.endTime)
        );
        if (existingConflict) {
          const m = musicians.find(m => m.id === newSched.uid);
          const name = m ? (m.war_name || m.name) : 'Militar';
          conflicts.push(`- ${name} (em "${existingConflict.title}")`);
        } else {
          const internalConflict = newSchedules.find(
            s => s !== newSched && s.uid === newSched.uid && timesOverlap(s.startTime, s.endTime, newSched.startTime, newSched.endTime)
          );
          if (internalConflict) {
             const m = musicians.find(m => m.id === newSched.uid);
             const name = m ? (m.war_name || m.name) : 'Militar';
             const conflictStr = `- ${name} (em múltiplas escalas nesta tela)`;
             if (!conflicts.includes(conflictStr)) conflicts.push(conflictStr);
          }
        }
      }

      const uniqueConflicts = [...new Set(conflicts)];
      if (uniqueConflicts.length > 0) {
        const confirmMsg = `Atenção! O(s) usuário(s) já tem uma escala de serviço nessa mesma data e horário:\n\n${uniqueConflicts.join('\n')}\n\nDeseja autorizar e duplicar o(s) nome(s) mesmo assim?`;
        if (!window.confirm(confirmMsg)) {
          setLoading(false);
          return;
        }
      }

      // 2. Salvar todos os documentos e preparar notificações com gerenciamento estrito de 1 notificação por horário
      const batchPushedUserIds = new Set<string>();
      let primaryScaleId = '';
      const createdScalesList: Array<{ id: string; doc: any }> = [];

      for (const d of docsToCreate) {
        const scaleRef = await addDoc(collection(db, "scales"), {
          ...d,
          createdAt: serverTimestamp()
        });
        if (!primaryScaleId) primaryScaleId = scaleRef.id;
        createdScalesList.push({ id: scaleRef.id, doc: d });

        // Auditoria
        if (currentUser) {
          await addDoc(collection(db, "audit_logs"), {
            userId: currentUser.uid,
            userName: adminName,
            action: 'create',
            entityId: scaleRef.id,
            entityTitle: d.title,
            timestamp: serverTimestamp()
          });
        }
      }

      // Mapeia todas as escalas criadas para cada usuário no lote
      const userToScalesMap = new Map<string, Array<{ scaleId: string; doc: any }>>();

      createdScalesList.forEach(({ id: scaleId, doc: d }) => {
        const notifyIds = new Set<string>();
        if (d.serviceChief?.id) notifyIds.add(d.serviceChief.id);
        if (d.musicians) d.musicians.forEach((m: any) => { if (m?.id) notifyIds.add(m.id); });
        if (d.expediente) {
          const e = d.expediente;
          [e.regenteMaestroId, e.regenteId, e.arquivoId, e.sargenteacaoId, e.p4FinancasTransporteId].forEach(id => { if (id) notifyIds.add(id); });
          e.administrativo?.forEach((m: any) => { if (m?.id) notifyIds.add(m.id); });
          e.obra?.forEach((m: any) => { if (m?.id) notifyIds.add(m.id); });
          e.permanencia?.forEach((m: any) => { if (m?.id) notifyIds.add(m.id); });
        }

        notifyIds.forEach(uid => {
          if (!uid) return;
          if (!userToScalesMap.has(uid)) {
            userToScalesMap.set(uid, []);
          }
          userToScalesMap.get(uid)!.push({ scaleId, doc: d });
        });
      });

      // Para cada usuário, seleciona estritamente UMA notificação por horário:
      // se houver rotina administrativa e uma escala de evento no mesmo horário/dia,
      // prioriza a notificação da escala específica de evento e descarta a da rotina.
      const notificationsToInsert: Array<{
        userId: string;
        scaleId: string;
        scaleTitle: string;
        scaleDate: string;
        scaleStartTime: string;
        scaleEndTime: string;
        format: string;
      }> = [];

      userToScalesMap.forEach((userScales, uid) => {
        const chosenScales: Array<{ scaleId: string; doc: any }> = [];

        for (const candidate of userScales) {
          const conflictIndex = chosenScales.findIndex(chosen =>
            areScalesSameScheduleOrOverlapping(
              {
                date: chosen.doc.date,
                startTime: chosen.doc.startTime || chosen.doc.departureTime,
                endTime: chosen.doc.endTime || chosen.doc.returnTime,
                format: chosen.doc.format,
                title: chosen.doc.title
              },
              {
                date: candidate.doc.date,
                startTime: candidate.doc.startTime || candidate.doc.departureTime,
                endTime: candidate.doc.endTime || candidate.doc.returnTime,
                format: candidate.doc.format,
                title: candidate.doc.title
              }
            )
          );

          if (conflictIndex === -1) {
            chosenScales.push(candidate);
          } else {
            const existingChosen = chosenScales[conflictIndex];
            const isExistingExp = isExpedienteScale(existingChosen.doc);
            const isCandidateExp = isExpedienteScale(candidate.doc);

            // Prioriza evento específico sobre rotina administrativa
            if (isExistingExp && !isCandidateExp) {
              chosenScales[conflictIndex] = candidate;
            }
          }
        }

        chosenScales.forEach(({ scaleId, doc: d }) => {
          batchPushedUserIds.add(uid);
          notificationsToInsert.push({
            userId: uid,
            scaleId: scaleId,
            scaleTitle: d.format === 'Expediente Administrativo' ? `${d.format}` : d.title,
            scaleDate: d.date,
            scaleStartTime: d.startTime || d.departureTime || '',
            scaleEndTime: d.endTime || d.returnTime || '',
            format: d.format || ''
          });
        });
      });

      // Grava no Firestore as notificações deduplicadas
      if (notificationsToInsert.length > 0) {
        // Divide em lotes de no máximo 450 para segurança do batch
        for (let i = 0; i < notificationsToInsert.length; i += 450) {
          const slice = notificationsToInsert.slice(i, i + 450);
          const batch = writeBatch(db);
          slice.forEach(item => {
            const nRef = doc(collection(db, 'notifications'));
            batch.set(nRef, {
              userId: item.userId,
              scaleId: item.scaleId,
              scaleTitle: item.scaleTitle,
              scaleDate: item.scaleDate,
              scaleStartTime: item.scaleStartTime,
              scaleEndTime: item.scaleEndTime,
              format: item.format,
              read: false,
              createdAt: serverTimestamp()
            });
          });
          await batch.commit();
        }

        // Se foram inseridas notificações de escalas específicas, limpa qualquer notificação
        // pré-existente de Expediente Administrativo que estivesse não lida para o mesmo dia e horário
        for (const notif of notificationsToInsert) {
          if (!isExpedienteScale(notif.scaleTitle)) {
            try {
              const oldExpQ = query(
                collection(db, 'notifications'),
                where('userId', '==', notif.userId),
                where('scaleDate', '==', notif.scaleDate),
                where('read', '==', false)
              );
              const oldSnap = await getDocs(oldExpQ);
              const toDelete: string[] = [];
              oldSnap.docs.forEach(oldDoc => {
                const oldData = oldDoc.data();
                if (oldDoc.id !== notif.scaleId && isExpedienteScale(oldData.scaleTitle || oldData.format)) {
                  toDelete.push(oldDoc.id);
                }
              });
              if (toDelete.length > 0) {
                const delBatch = writeBatch(db);
                toDelete.forEach(did => delBatch.delete(doc(db, 'notifications', did)));
                await delBatch.commit();
              }
            } catch (cleanErr) {
              console.warn('Aviso ao limpar notificações redundantes de expediente:', cleanErr);
            }
          }
        }
      }

      // Dispara apenas UMA notificação push para cada músico único envolvido no lote postado
      const uniquePushUsers = Array.from(batchPushedUserIds);
      if (uniquePushUsers.length > 0) {
        fetch('/api/notifications/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            userIds: uniquePushUsers, 
            title: 'Banda de Música PMPR', 
            scaleId: primaryScaleId 
          })
        }).catch(e => console.warn("Push error", e));
      }

      // Se esta escala foi gerada a partir de uma previsão de serviço, preserva a previsão marcando-a como "Escala Efetivada"
      if (originForecast?.id) {
        try {
          await updateDoc(doc(db, 'scales', originForecast.id), {
            forecastStatus: 'efetivada',
            status: 'forecast_efetivada',
            convertedScaleId: primaryScaleId || null,
            convertedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (updErr) {
          console.error("Erro ao marcar previsão como efetivada:", updErr);
        }
      }

      setCreatedScales(docsToCreate);
      setSuccess(true);
      setLoading(false);
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Erro ao publicar. Tente novamente.");
      setLoading(false);
    }
  };

  if (success) {
    const formattedDate = sharedDate.includes('-')
      ? sharedDate.split('-').reverse().join('/')
      : sharedDate;

    const handleViewPdf = async () => {
      setPdfLoading(true);
      try {
        await viewDailyScalesPDF(createdScales, musicians);
      } catch (e) {
        console.error(e);
      } finally {
        setPdfLoading(false);
      }
    };

    const handleDownloadPdf = async () => {
      setPdfLoading(true);
      try {
        await generateDailyScalesPDF(createdScales, musicians);
      } catch (e) {
        console.error(e);
      } finally {
        setPdfLoading(false);
      }
    };

    const handleShareWhatsApp = () => {
      const msg = buildScaleWhatsAppMessage(createdScales, sharedDate);
      const url = getWhatsAppBroadcastUrl(msg);
      window.open(url, '_blank');
    };

    return (
      <div className="bg-background-light dark:bg-background-dark font-sans min-h-screen flex flex-col items-center justify-center p-4">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95, y: 10 }} 
          animate={{ opacity: 1, scale: 1, y: 0 }} 
          className="flex flex-col items-center justify-center p-6 sm:p-8 text-center max-w-lg w-full bg-white dark:bg-gray-900 rounded-3xl border border-gray-100 dark:border-gray-800 shadow-xl"
        >
          <div className="size-20 bg-green-100 dark:bg-green-900/30 text-green-500 rounded-full flex items-center justify-center mb-5 ring-8 ring-green-50 dark:ring-green-900/10">
            <span className="material-symbols-outlined text-[44px]">check_circle</span>
          </div>

          <h2 className="text-2xl font-bold text-white mb-2">
            Escalas Publicadas com Sucesso!
          </h2>

          <p className="text-gray-400 text-sm leading-relaxed mb-6">
            A rotina e os serviços para o dia <strong className="text-gray-800 dark:text-gray-200">{formattedDate}</strong> foram salvos no sistema e o efetivo foi notificado.
          </p>

          {/* Resumo dos serviços criados */}
          {createdScales.length > 0 && (
            <div className="w-full bg-gray-50 dark:bg-gray-800/60 rounded-2xl p-4 mb-6 border border-gray-100 dark:border-gray-800 text-left">
              <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400 block mb-2">
                Serviços Cadastrados ({createdScales.length})
              </span>
              <ul className="space-y-1.5 text-xs text-gray-300">
                {createdScales.map((s, idx) => (
                  <li key={idx} className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">
                      {s.format === 'Expediente Administrativo' ? '🏛️ Expediente Administrativo' : `🎺 ${s.title || s.format}`}
                    </span>
                    <span className="text-[11px] text-gray-400 whitespace-nowrap">
                      {s.startTime ? `${s.startTime}${s.endTime ? ` - ${s.endTime}` : ''}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Ações: PDF e WhatsApp */}
          <div className="w-full flex flex-col gap-3 mb-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleViewPdf}
                disabled={pdfLoading}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-primary/10 hover:bg-primary/20 text-primary dark:text-blue-400 font-bold text-sm rounded-xl transition-all border border-primary/20 shadow-sm active:scale-95 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[20px]">visibility</span>
                {pdfLoading ? 'Gerando...' : 'Visualizar PDF'}
              </button>

              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={pdfLoading}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-bold text-sm rounded-xl transition-all border border-gray-200 dark:border-gray-700 shadow-sm active:scale-95 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[20px]">download</span>
                {pdfLoading ? 'Baixando...' : 'Baixar PDF'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleShareWhatsApp}
              className="w-full flex items-center justify-center gap-2.5 py-3.5 px-4 bg-[#25D366] hover:bg-[#20bd5a] text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-green-500/20 active:scale-95"
            >
              <svg className="size-5 fill-current" viewBox="0 0 24 24">
                <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.711 2.598 2.664-.699c.971.53 1.83.811 2.795.811 3.182 0 5.768-2.587 5.768-5.766 0-3.18-2.586-5.767-5.767-5.767zm7.558 5.766c0 4.167-3.391 7.558-7.558 7.558-1.309 0-2.535-.341-3.619-.937l-4.412 1.157 1.177-4.298c-.689-1.139-1.077-2.457-1.077-3.48 0-4.167 3.391-7.558 7.558-7.558 4.167 0 7.558 3.391 7.558 7.558zm-3.084 3.738c-.147.414-.737.765-1.189.865-.393.086-.906.155-2.616-.554-2.189-.907-3.606-3.136-3.715-3.282-.108-.146-.889-1.184-.889-2.259 0-1.074.561-1.603.76-1.821.199-.219.434-.274.579-.274.145 0 .29.002.417.008.134.007.313-.051.49.373.181.434.616 1.503.67 1.613.054.11.09.238.018.384-.073.146-.11.237-.218.365-.109.127-.229.284-.327.382-.109.109-.223.228-.096.446.127.218.564.93 1.209 1.505.83.74 1.531.968 1.749 1.077.218.109.345.091.472-.055.127-.145.544-.636.69-.854.145-.218.29-.182.49-.109.199.073 1.268.599 1.486.708.218.109.363.164.417.255.054.091.054.529-.093.943z"/>
              </svg>
              Compartilhar Escala no WhatsApp
            </button>
          </div>

          {/* Links de Navegação */}
          <div className="w-full flex items-center justify-between border-t border-gray-100 dark:border-gray-800 pt-4 text-xs font-semibold">
            <Link 
              href="/admin/scales" 
              className="text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white flex items-center gap-1 transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              Lista de Escalas
            </Link>

            <Link 
              href="/dashboard" 
              className="text-primary hover:underline flex items-center gap-1 transition-colors"
            >
              Início
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="bg-background-light dark:bg-background-dark min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="bg-transparent font-sans flex flex-col items-center lg:items-stretch w-full">
      <div className="relative w-full max-w-md lg:max-w-none bg-[#0b101b]/95 backdrop-blur-2xl lg:rounded-3xl border border-white/[0.08] flex flex-col h-full min-h-screen lg:min-h-0 shadow-2xl shadow-black/80 text-white pb-28">
        <header className="sticky top-0 z-20 bg-[#0b101b]/95 backdrop-blur-md px-4 lg:px-6 py-3.5 flex items-center justify-between border-b border-white/[0.08] lg:rounded-t-3xl">
          <Link href="/admin/scales">
            <button className="flex items-center justify-center p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-colors text-white">
              <span className="material-symbols-outlined">close</span>
            </button>
          </Link>
          <div className="flex flex-col items-center flex-1">
            <h1 className="text-lg font-black text-white leading-none tracking-tight">Nova Escala</h1>
            <span className="text-[9px] font-black text-blue-400 uppercase tracking-widest mt-1 bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 rounded-full">Multi-Escala v2</span>
          </div>
          <div className="size-10" /> {/* Spacer */}
        </header>

        {/* Quick nav Gestor - Nova Escala, Escala Operacional, Previsão de Serviço, Permuta */}
        <div className="px-4 lg:px-6 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar bg-[#070b12]/90 border-b border-white/[0.08] shrink-0">
          <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 border border-blue-400/30 px-4 sm:px-5 text-xs sm:text-sm font-black text-white shadow-lg shadow-blue-900/50 whitespace-nowrap cursor-pointer">Nova Escala</button>
          <Link href="/admin/scales/operational" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer">Nova Escala Operacional</button>
          </Link>
          <Link href="/admin/forecasts" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer">Previsão de Serviço</button>
          </Link>
          <Link href="/admin/swaps" className="shrink-0">
            <button type="button" className="flex h-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer">Permuta</button>
          </Link>
        </div>

        <main className="flex-1 p-4 flex flex-col gap-6">
          {originForecast && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-600/50 rounded-2xl p-4 flex items-center justify-between gap-3 text-amber-900 dark:text-amber-200 shadow-sm">
              <div className="flex items-center gap-3 min-w-0">
                <div className="size-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <span className="material-symbols-outlined text-[22px]">calendar_clock</span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">
                    Gerando Escala a partir da Previsão: <span className="underline">{originForecast.title}</span> ({fmtDate(originForecast.date)})
                    {originForecast.protocolNumber && (
                      <span className="ml-2 font-mono text-xs bg-amber-200/70 dark:bg-amber-900/50 px-2 py-0.5 rounded-md text-amber-950 dark:text-amber-200">
                        Prot: {originForecast.protocolNumber}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                    Os dados foram pré-preenchidos. Ao publicar a escala, a previsão permanecerá na lista marcada como <strong>Escala Efetivada</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOriginForecast(null)}
                className="text-xs font-bold text-amber-800 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors shrink-0"
              >
                Desvincular
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <h2 className="text-xl font-bold text-white">Criar Escala de Serviço</h2>
            <p className="text-sm text-gray-400 leading-relaxed">Selecione a data e organize a rotina administrativa e eventos.</p>
          </div>

          {/* Atalho para Escaneamento e Importação de Escala Externa */}
          <Link href="/admin/scales/import">
            <div className="bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-blue-500/10 border border-indigo-500/30 hover:border-indigo-500/60 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-all group cursor-pointer">
              <div className="flex items-center gap-3 min-w-0">
                <div className="size-11 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <span className="material-symbols-outlined text-[26px]">document_scanner</span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-white truncate">Importar Escala de Documento / PDF</p>
                    <span className="text-[10px] font-black uppercase tracking-wider bg-indigo-500/20 text-indigo-400 px-2 py-0.5 rounded-full shrink-0">
                      Automático
                    </span>
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">
                    Faça upload de PDF ou texto de escala externa para varrer e marcar os músicos automaticamente com suas funções.
                  </p>
                </div>
              </div>
              <span className="material-symbols-outlined text-gray-400 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all text-[22px] shrink-0">
                arrow_forward
              </span>
            </div>
          </Link>

          {error && (
            <div className="bg-red-50 text-red-600 p-3 rounded-xl border border-red-100 text-sm font-semibold">
              {error}
            </div>
          )}

          {/* 1. Seleção da Data e Tipo (Compartilhada) */}
          <div className="bg-[#080d16]/90 p-5 rounded-3xl border border-white/[0.08] flex flex-col gap-4 shadow-xl shadow-black/50">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <label className="flex flex-col gap-2 min-w-0">
                <span className="text-sm font-bold text-gray-300 uppercase tracking-wider truncate">Data Geral</span>
                <input 
                  type="date" value={sharedDate} onChange={e => setSharedDate(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all" 
                />
              </label>
              
              <label className="flex flex-col gap-2 min-w-0">
                <span className="text-sm font-bold text-gray-300 uppercase tracking-wider truncate">Tipo</span>
                <div className="relative min-w-0">
                  <select 
                    value={sharedClassification} 
                    onChange={e => setSharedClassification(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all appearance-none"
                  >
                    <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="completa">Escala Completa</option>
                    <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="provisoria">Escala Provisória</option>
                    <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="folga">FOLGA</option>
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-gray-400">
                    <span className="material-symbols-outlined text-[18px]">expand_more</span>
                  </div>
                </div>
              </label>
            </div>

            {sharedClassification !== 'folga' && (
              <label className="flex flex-col gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[18px] text-primary">draw</span>
                    Responsável por Assinar a Escala (PDF)
                  </span>
                  <span className="text-[10px] text-gray-400 font-semibold uppercase">Assinatura Eletrônica</span>
                </div>
                <div className="relative">
                  <select 
                    value={signerSelection} 
                    onChange={e => setSignerSelection(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white text-white px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all appearance-none"
                  >
                    <option value="">— Selecione o Responsável pela Assinatura —</option>
                    {signerOptions.map(opt => (
                      <option key={opt.key} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-gray-400">
                    <span className="material-symbols-outlined text-[18px]">expand_more</span>
                  </div>
                </div>
              </label>
            )}
          </div>

          {sharedClassification !== 'folga' && (
            <>
              {/* Abas: Formulário / Quadro de Escalação */}
              <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#080d16]/90 rounded-2xl border border-white/[0.08]" role="tablist">
                {([['form', 'Formulário', 'edit_note'], ['board', 'Quadro de Escalação', 'groups']] as const).map(([mode, label, icon]) => (
                  <button
                    key={mode}
                    id={`tab-${mode}`}
                    type="button"
                    role="tab"
                    aria-selected={mode === 'board' ? (viewMode === 'board' || boardPopout) : viewMode === mode}
                    onClick={() => handleTabClick(mode)}
                    className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-black uppercase tracking-wide transition-all ${(mode === 'board' ? (viewMode === 'board' || boardPopout) : viewMode === mode) ? 'bg-white dark:bg-gray-900 text-primary shadow-sm' : 'text-gray-500'}`}
                  >
                    <span className="material-symbols-outlined text-[18px]">{icon}</span>
                    {label}
                    {mode === 'board' && <span className="material-symbols-outlined text-[14px] hidden lg:inline">open_in_new</span>}
                  </button>
                ))}
              </div>

              {boardWin && (
                <PopoutWindow win={boardWin} title="Quadro de Escalação — Banda de Música PMPR" onClose={() => setBoardWin(null)}>
                  <div className="flex flex-col gap-3">
                    <h1 className="text-lg font-bold text-white">Quadro de Escalação</h1>
                    {error && <div className="bg-red-50 text-red-600 p-3 rounded-xl border border-red-100 text-sm font-semibold">{error}</div>}
                    <AvailabilityBoard
                      date={sharedDate}
                      musicians={musicians}
                      occupations={occupations}
                      isAvailable={(m) => isMusicianAvailable(m, sharedDate)}
                      getLabel={getMusicianLabel}
                      onAssign={handleBoardAssign}
                      onUnassign={handleBoardUnassign}
                    />
                  </div>
                </PopoutWindow>
              )}

              {viewMode === 'board' ? (
                <AvailabilityBoard
                  date={sharedDate}
                  musicians={musicians}
                  occupations={occupations}
                  isAvailable={(m) => isMusicianAvailable(m, sharedDate)}
                  getLabel={getMusicianLabel}
                  onAssign={handleBoardAssign}
                  onUnassign={handleBoardUnassign}
                />
              ) : (
              <>
              {/* 2. Bloco: Expediente Administrativo */}
              <div className={`bg-[#080d16]/90 rounded-3xl border border-white/[0.08] flex flex-col shadow-xl shadow-black/50 overflow-hidden transition-all ${includeExpediente ? 'border-blue-100 dark:border-blue-900/30' : 'border-gray-200 dark:border-gray-800 opacity-70'}`}>
            <div className="px-4 py-4 flex items-center justify-between w-full">
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className="relative inline-flex items-center">
                  <input type="checkbox" className="sr-only peer" checked={includeExpediente} onChange={() => setIncludeExpediente(!includeExpediente)} />
                  <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
                </div>
                <h3 className={`text-sm font-black uppercase tracking-widest flex items-center gap-2 ${includeExpediente ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'}`}>
                  <span className="material-symbols-outlined text-[18px]">rule</span>
                  Expediente Administrativo
                </h3>
              </label>
              
              <button 
                type="button"
                onClick={() => setShowExpediente(!showExpediente)}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
                disabled={!includeExpediente}
              >
                <span className={`material-symbols-outlined transition-transform duration-300 ${!includeExpediente ? 'text-gray-300 dark:text-gray-600' : 'text-blue-400'} ${showExpediente && includeExpediente ? 'rotate-180' : ''}`}>expand_more</span>
              </button>
            </div>

            {showExpediente && includeExpediente && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} className="px-4 pb-5 flex flex-col gap-5 border-t border-blue-50 dark:border-blue-900/20 pt-4">
                <div className="grid grid-cols-2 gap-3 min-w-0">
                  <label className="flex flex-col gap-2 min-w-0">
                    <span className="text-xs font-bold text-gray-500 uppercase truncate">Início</span>
                    <input type="time" value={expediente.startTime} onChange={e => setExpediente(p => ({ ...p, startTime: e.target.value }))} className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none" />
                  </label>
                  <label className="flex flex-col gap-2 min-w-0">
                    <span className="text-xs font-bold text-gray-500 uppercase truncate">Término</span>
                    <input type="time" value={expediente.endTime} onChange={e => setExpediente(p => ({ ...p, endTime: e.target.value }))} className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none" />
                  </label>
                </div>

                <label className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Referência</span>
                    <button type="button" onClick={() => setExpediente(p => ({ ...p, referencia: 'Determinação do Sr. Maestro Chefe da Banda de Música.' }))} className="text-[9px] font-black text-primary uppercase">Padrão Maestro</button>
                  </div>
                  <input type="text" value={expediente.referencia} onChange={e => setExpediente(p => ({ ...p, referencia: e.target.value }))} className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none" placeholder="Referência..." />
                </label>

                {/* Roles Selection */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[
                    { label: 'Maestro Chefe', field: 'regenteMaestro', role: 'comandante da banda de música' },
                    { label: 'Regente', field: 'regente', role: 'subcomandante da banda de música' },
                    { label: 'Arquivo', field: 'arquivo', admin: true },
                    { label: 'Sargenteação', field: 'sargenteacao', admin: true },
                    { label: 'P4 / Finanças', field: 'p4FinancasTransporte', admin: true }
                  ].map(r => (
                    <label key={r.field} className="flex flex-col gap-1.5">
                      <span className="text-[10px] font-bold text-gray-500 uppercase">{r.label}</span>
                      <div className="relative">
                        <select 
                          value={(expediente as any)[r.field]} 
                          onChange={e => setExpediente(p => ({ ...p, [r.field]: e.target.value }))}
                          className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white text-white px-3 py-2.5 text-sm appearance-none outline-none"
                        >
                          <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="">— Selecione —</option>
                          {musicians.filter(m => r.role ? (m.instrument || '').toLowerCase() === r.role : isAdminFunction(m)).map(m => {
                            const available = isMusicianAvailable(m, sharedDate);
                            return <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" key={m.id} value={m.id} disabled={!available}>{available ? getMusicianLabel(m.id) : `🔒 ${getMusicianLabel(m.id)}`}</option>;
                          })}
                        </select>
                        <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-gray-400">
                          <span className="material-symbols-outlined text-[18px]">expand_more</span>
                        </div>
                      </div>
                    </label>
                  ))}
                </div>

                {/* List Selection Group */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(['administrativo', 'obra', 'permanencia'] as const).map(group => (
                    <div key={group} className="flex flex-col gap-2">
                      <span className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                        {group.charAt(0).toUpperCase() + group.slice(1)}
                        <span className="text-primary">{expediente[group].length} sel.</span>
                      </span>
                      <div className="flex flex-wrap gap-1 min-h-[24px]">
                        {expediente[group].map(id => (
                          <span key={id} onClick={() => toggleMulti(group, id)} className="cursor-pointer inline-flex items-center gap-1 text-[10px] bg-primary/10 text-primary rounded-full px-2 py-0.5 font-bold">
                            {getMusicianLabel(id)}
                          </span>
                        ))}
                      </div>
                      <div className="bg-[#070b12]/90 rounded-2xl border border-white/[0.08] max-h-[160px] overflow-y-auto no-scrollbar py-1 divide-y divide-white/[0.04]">
                        {musicians.map(m => {
                          const available = isMusicianAvailable(m, sharedDate);
                          const checked = expediente[group].includes(m.id);
                          return (
                            <label key={m.id} className={`flex items-center gap-3 px-3 py-2 transition-colors ${!available ? 'opacity-50 cursor-not-allowed bg-white/[0.02]' : checked ? 'bg-blue-600/20 cursor-pointer' : 'hover:bg-white/[0.04] cursor-pointer'}`}>
                              <input type="checkbox" checked={checked} disabled={!available} onChange={() => toggleMulti(group, m.id)} className="size-3.5 rounded border-white/20 bg-white/10 text-blue-500 disabled:opacity-50" />
                              <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                                <span className={`text-xs font-medium leading-tight ${!available ? 'text-slate-500' : 'text-white'}`}>{getMusicianLabel(m.id)}</span>
                                {!available && (
                                  <MilitaryStatusBadge status={m.militaryStatus || 'Afastado'} size="xs" />
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}

            {showExpediente && includeExpediente && (
              <div className="px-4 pb-4">
                <button 
                  type="button"
                  onClick={() => handleCreateScale(true)}
                  disabled={loading || !sharedDate}
                  className="w-full py-3 rounded-xl bg-blue-600 text-white text-xs font-black flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors disabled:opacity-50 uppercase tracking-widest"
                >
                  Publicar Somente Rotina
                  <span className="material-symbols-outlined text-[16px]">send</span>
                </button>
              </div>
            )}
          </div>

          <div className="h-px bg-gray-100 dark:bg-gray-800 my-2" />

          {/* 3. Lista de Escalas Extras (Documentos Independentes) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {extraServices.map((service, index) => (
              <motion.div 
                key={service.id} 
                initial={{ opacity: 0, y: 20 }} 
                animate={{ opacity: 1, y: 0 }}
                className="bg-[#080d16]/90 p-5 sm:p-6 rounded-3xl border border-white/[0.08] flex flex-col gap-4 shadow-2xl shadow-black/60"
              >
                <div className="flex items-center justify-between border-b border-gray-50 dark:border-gray-800 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="size-6 rounded-full bg-primary text-white flex items-center justify-center text-[10px] font-black">{index + 1}</div>
                    <h3 className="text-sm font-bold text-white uppercase tracking-tighter">Escala de Serviço Extra</h3>
                  </div>
                  <button type="button" onClick={() => removeExtraService(service.id)} className="text-red-500 p-1 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-all">
                    <span className="material-symbols-outlined text-[20px]">delete</span>
                  </button>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-gray-500 uppercase">Título do Evento</span>
                  <input 
                    type="text" value={service.title} onChange={e => updateExtraService(service.id, 'title', e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none" placeholder="Ex: Concerto de Natal" 
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold text-gray-500 uppercase">Formato</span>
                  <div className="relative">
                    <select 
                      value={service.format} onChange={e => updateExtraService(service.id, 'format', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none appearance-none transition-all"
                    >
                      <option>Ensaio</option>
                      <option>Expediente Administrativo</option>
                      <option>Apresentação local fechado</option>
                      <option>Apresentação local aberto</option>
                      <option>Formatura Militar</option>
                      <option>Viagem</option>
                      <option>Outros</option>
                    </select>
                    <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400">
                      <span className="material-symbols-outlined text-[16px]">expand_more</span>
                    </div>
                  </div>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold text-gray-500 uppercase">Formação Musical</span>
                  <input 
                    type="text" value={service.musicalFormation || ''} onChange={e => updateExtraService(service.id, 'musicalFormation', e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none" placeholder="Ex: Banda Completa, Quarteto de Saxofones, etc." 
                  />
                </label>

                {service.format === 'Outros' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Descreva o Formato</span>
                    <input 
                      type="text" value={service.customFormat} onChange={e => updateExtraService(service.id, 'customFormat', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm outline-none" 
                    />
                  </label>
                )}

                {service.format === 'Viagem' ? (
                  <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 flex flex-col gap-4">
                    <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-400 font-bold text-xs uppercase tracking-wider">
                      <span className="material-symbols-outlined text-[16px]">flight_takeoff</span>
                      Dados da Viagem
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[10px] font-bold text-gray-600 dark:text-gray-400 uppercase">Saída de Curitiba</span>
                        <input
                          type="time"
                          value={service.tripDetails?.departureFromCuritiba || service.departureTime || ''}
                          onChange={e => {
                            updateTripDetails(service.id, 'departureFromCuritiba', e.target.value);
                            updateExtraService(service.id, 'departureTime', e.target.value);
                          }}
                          className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[10px] font-bold text-gray-600 dark:text-gray-400 uppercase">Chegada ao Destino</span>
                        <input
                          type="time"
                          value={service.tripDetails?.arrivalAtDestination || ''}
                          onChange={e => updateTripDetails(service.id, 'arrivalAtDestination', e.target.value)}
                          className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm"
                        />
                      </label>
                    </div>

                    {/* Serviços / Cidades no Destino */}
                    <div className="flex flex-col gap-3">
                      <span className="text-[10px] font-bold text-gray-600 dark:text-gray-400 uppercase">Serviço(s) no Destino</span>
                      {(service.tripDetails?.destinations || []).map((dest: any, dIdx: number) => (
                        <div key={dest.id || dIdx} className="p-3 bg-white dark:bg-gray-800/90 rounded-lg border border-indigo-100 dark:border-indigo-900/30 flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                              Cidade / Serviço {dIdx + 1}
                            </span>
                            {(service.tripDetails?.destinations?.length || 0) > 1 && (
                              <button
                                type="button"
                                onClick={() => removeDestination(service.id, dIdx)}
                                className="text-red-500 hover:text-red-700 text-xs flex items-center gap-1 font-semibold"
                              >
                                <span className="material-symbols-outlined text-[14px]">delete</span>
                                Remover
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Cidade (ex: Ponta Grossa)"
                              value={dest.city || ''}
                              onChange={e => updateDestination(service.id, dIdx, 'city', e.target.value)}
                              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs bg-gray-50 dark:bg-gray-900"
                            />
                            <input
                              type="text"
                              placeholder="Local (ex: Praça Central, Teatro Ópera)"
                              value={dest.location || ''}
                              onChange={e => updateDestination(service.id, dIdx, 'location', e.target.value)}
                              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs bg-gray-50 dark:bg-gray-900"
                            />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                            <input
                              type="text"
                              placeholder="Título do serviço (opcional)"
                              value={dest.serviceTitle || ''}
                              onChange={e => updateDestination(service.id, dIdx, 'serviceTitle', e.target.value)}
                              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs bg-gray-50 dark:bg-gray-900 md:col-span-1"
                            />
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-gray-500">Início:</span>
                              <input
                                type="time"
                                value={dest.startTime || ''}
                                onChange={e => updateDestination(service.id, dIdx, 'startTime', e.target.value)}
                                className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs bg-gray-50 dark:bg-gray-900"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-gray-500">Término:</span>
                              <input
                                type="time"
                                value={dest.endTime || ''}
                                onChange={e => updateDestination(service.id, dIdx, 'endTime', e.target.value)}
                                className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs bg-gray-50 dark:bg-gray-900"
                              />
                            </div>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() => addDestination(service.id)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-100/60 dark:bg-indigo-900/30 hover:bg-indigo-100 rounded-lg transition-colors border border-dashed border-indigo-300 dark:border-indigo-700"
                      >
                        <span className="material-symbols-outlined text-[16px]">add_location_alt</span>
                        + Adicionar outra cidade / serviço no destino
                      </button>
                    </div>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-[10px] font-bold text-gray-600 dark:text-gray-400 uppercase">Previsão de Retorno para Curitiba</span>
                      <input
                        type="time"
                        value={service.tripDetails?.returnToCuritiba || service.returnTime || ''}
                        onChange={e => {
                          updateTripDetails(service.id, 'returnToCuritiba', e.target.value);
                          updateExtraService(service.id, 'returnTime', e.target.value);
                        }}
                        className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-3 min-w-0">
                      {service.format !== 'Ensaio' && service.format !== 'Expediente Administrativo' && (
                        <label className="flex flex-col gap-1.5 min-w-0">
                          <span className="text-[10px] font-bold text-gray-500 uppercase truncate">Saída da BM</span>
                          <input type="time" value={service.departureTime} onChange={e => updateExtraService(service.id, 'departureTime', e.target.value)} className="w-full min-w-0 rounded-xl border border-gray-200 dark:border-gray-700 bg-amber-50 dark:bg-amber-900/10 px-3 py-2 text-sm" />
                        </label>
                      )}
                      <label className={`flex flex-col gap-1.5 min-w-0 ${(service.format === 'Ensaio' || service.format === 'Expediente Administrativo') ? 'col-span-2' : ''}`}>
                        <span className="text-[10px] font-bold text-gray-500 uppercase truncate">Início</span>
                        <input type="time" value={service.startTime} onChange={e => updateExtraService(service.id, 'startTime', e.target.value)} className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm" />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-3 min-w-0">
                      <label className="flex flex-col gap-1.5 min-w-0">
                        <span className="text-[10px] font-bold text-gray-500 uppercase truncate">Término</span>
                        <input type="time" value={service.endTime} onChange={e => updateExtraService(service.id, 'endTime', e.target.value)} className="w-full min-w-0 rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm" />
                      </label>
                      {service.format !== 'Ensaio' && service.format !== 'Expediente Administrativo' && (
                        <label className="flex flex-col gap-1.5 min-w-0">
                          <span className="text-[10px] font-bold text-gray-500 uppercase truncate">Retorno</span>
                          <input type="time" value={service.returnTime} onChange={e => updateExtraService(service.id, 'returnTime', e.target.value)} className="w-full min-w-0 rounded-xl border border-gray-200 dark:border-gray-700 bg-blue-50 dark:bg-blue-900/10 px-3 py-2 text-sm" />
                        </label>
                      )}
                    </div>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-bold text-gray-500 uppercase">Local</span>
                      <input type="text" value={service.location} onChange={e => updateExtraService(service.id, 'location', e.target.value)} className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm" />
                    </label>
                  </>
                )}

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold text-gray-500 uppercase">Uniforme</span>
                  <div className="relative">
                    <select 
                      value={service.uniform} onChange={e => updateExtraService(service.id, 'uniform', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2.5 text-sm outline-none appearance-none transition-all"
                    >
                      <option>Especial A1-A / A1-B</option>
                      <option>Outros</option>
                    </select>
                    <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400">
                      <span className="material-symbols-outlined text-[16px]">expand_more</span>
                    </div>
                  </div>
                </label>

                {service.uniform === 'Outros' && (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Descreva o Uniforme</span>
                    <input 
                      type="text" value={service.customUniform} onChange={e => updateExtraService(service.id, 'customUniform', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm outline-none" 
                    />
                  </label>
                )}

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-gray-500 uppercase">Observações:</span>
                  <textarea 
                    value={service.repertoire} onChange={e => updateExtraService(service.id, 'repertoire', e.target.value)}
                    className="w-full rounded-xl border border-white/[0.10] bg-white/[0.03] hover:bg-white/[0.05] focus:border-blue-500 text-white px-3 py-2 text-sm outline-none resize-none font-mono" rows={3} placeholder={'Observações da escala, repertório ou orientações...'}
                  />
                </label>

                {/* Chief Selection */}
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-amber-600 uppercase flex items-center gap-1">
                    <span className="material-symbols-outlined text-[16px]">military_tech</span>
                    Chefe do Serviço
                  </span>
                  <select 
                    value={service.serviceChief} 
                    onChange={e => updateExtraService(service.id, 'serviceChief', e.target.value)}
                    className="w-full rounded-xl border border-amber-500/30 bg-amber-500/10 text-white px-3 py-2.5 text-sm outline-none focus:border-amber-400"
                  >
                    <option className="bg-[#0b101b] text-white" value="">— Selecione o Chefe —</option>
                    {musicians.filter(m => isMusicianAvailable(m, sharedDate)).map(m => (
                      <option className="bg-[#0b101b] text-white" key={m.id} value={m.id}>{getMusicianLabel(m.id)}</option>
                    ))}
                  </select>
                </label>

                {/* Musicians Selection */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-400 uppercase">Efetivo Escalado ({service.selectedMusicians.length})</span>
                    <button type="button" onClick={() => updateExtraService(service.id, 'selectedMusicians', [])} className="text-[10px] font-bold text-slate-400 hover:text-red-400 uppercase cursor-pointer">Limpar</button>
                  </div>
                  
                  {recentScales.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto no-scrollbar py-1">
                      {recentScales.map(rs => (
                        <button key={rs.id} type="button" onClick={() => applySuggestion(service.id, rs.musicians)} className="flex-none bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 rounded-xl border border-white/[0.08] text-[10px] font-bold text-slate-200 transition-colors cursor-pointer">
                          {rs.title}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="bg-[#070b12]/90 rounded-2xl border border-white/[0.08] max-h-[240px] overflow-y-auto no-scrollbar divide-y divide-white/[0.06]">
                    {musicians.filter(m => m.id !== service.serviceChief).map(m => {
                      const available = isMusicianAvailable(m, sharedDate);
                      const checked = service.selectedMusicians.includes(m.id);
                      return (
                        <label key={m.id} className={`flex items-center gap-3 px-3.5 py-2.5 transition-colors ${!available ? 'opacity-50 cursor-not-allowed bg-white/[0.02]' : checked ? 'bg-blue-600/20 cursor-pointer' : 'hover:bg-white/[0.04] cursor-pointer'}`}>
                          <input type="checkbox" checked={checked} disabled={!available} onChange={() => handleMusicianToggle(service.id, m.id)} className="size-4 rounded border-white/25 bg-white/10 text-blue-500 focus:ring-blue-500 disabled:opacity-50 cursor-pointer" />
                          <div className="flex flex-col flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-xs font-bold leading-tight ${!available ? 'text-slate-500' : 'text-white'}`}>{getMusicianLabel(m.id)}</span>
                              {!available && (
                                <MilitaryStatusBadge status={m.militaryStatus || 'Afastado'} size="xs" />
                              )}
                            </div>
                            <span className="text-[9px] text-slate-400 uppercase leading-none mt-1 font-semibold">{m.instrument}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            ))}

            <button 
              type="button" 
              onClick={addExtraService}
              className="w-full py-8 rounded-3xl border-2 border-dashed border-blue-500/30 bg-blue-500/5 text-blue-400 hover:bg-blue-500/10 hover:border-blue-500/60 transition-all flex flex-col items-center justify-center gap-2 font-black text-xs uppercase tracking-[0.2em] shadow-xl shadow-black/40 min-h-[220px] cursor-pointer"
            >
              <span className="material-symbols-outlined text-[36px]">add_circle</span>
              Acrescentar Mais um Serviço Extra
            </button>
          </div>
              </>
              )}
            </>
          )}

        </main>

        <footer className="fixed bottom-0 left-0 right-0 p-4 bg-[#0b101b]/95 backdrop-blur-2xl border-t border-white/[0.08] shadow-2xl shadow-black/80 z-30 flex items-center justify-center">
          <div className="w-full max-w-md lg:max-w-xl">
            <button 
              disabled={loading || !sharedDate || (userRole !== 'admin' && userRole !== 'master' && userRole !== 'manager' && user?.email !== 'heliomardejesus87@gmail.com')}
              onClick={() => handleCreateScale(false)}
              className="w-full h-14 rounded-2xl bg-blue-600 hover:bg-blue-500 border border-blue-400/30 text-white font-black shadow-lg shadow-blue-900/50 hover:scale-[1.01] transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 disabled:active:scale-100 uppercase tracking-widest cursor-pointer"
            >
              {loading ? (
                <span className="material-symbols-outlined animate-spin text-[24px]">progress_activity</span>
              ) : sharedClassification === 'folga' ? (
                <>
                  Publicar Folga
                  <span className="material-symbols-outlined text-[20px]">event_available</span>
                </>
              ) : (
                <>
                  Publicar {1 + extraServices.length} {1 + extraServices.length === 1 ? 'Serviço' : 'Serviços'}
                  <span className="material-symbols-outlined text-[20px]">dynamic_form</span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
