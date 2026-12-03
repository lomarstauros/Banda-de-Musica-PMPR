'use client';

import Link from 'next/link';
import { motion } from 'motion/react';
import { useEffect, useState, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { doc, getDoc, updateDoc, serverTimestamp, query, orderBy, limit, getDocs, collection, writeBatch, addDoc, where } from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestore-errors';
import { isMusicianAvailable } from '@/lib/military-status';
import { sortByRankThenName } from '@/lib/sort-military';
import { MilitaryStatusBadge } from '@/components/ui/military-status-badge';
import { areScalesSameScheduleOrOverlapping, isExpedienteScale } from '@/lib/notification-dedup';
import { buildRange } from '@/components/scales/availability-board';

export default function AdminEditScalePage() {
  const params = useParams();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentScales, setRecentScales] = useState<any[]>([]);
  const [musicians, setMusicians] = useState<any[]>([]);
  const [previousMusicianIds, setPreviousMusicianIds] = useState<string[]>([]);

  const [formData, setFormData] = useState({
    title: '',
    date: '',
    departureTime: '',
    startTime: '',
    endTime: '',
    returnTime: '',
    location: '',
    uniform: 'Especial A1-A / A1-B',
    customUniform: '',
    format: 'Ensaio',
    customFormat: '',
    classification: 'completa'
  });

  const [musicalFormation, setMusicalFormation] = useState<string>('');
  const [tripDetails, setTripDetails] = useState<any>({
    departureFromCuritiba: '',
    arrivalAtDestination: '',
    destinations: [
      {
        id: '1',
        city: '',
        location: '',
        serviceTitle: '',
        startTime: '',
        endTime: ''
      }
    ],
    returnToCuritiba: ''
  });

  const addDestination = () => {
    setTripDetails((prev: any) => ({
      ...prev,
      destinations: [
        ...(prev.destinations || []),
        {
          id: Math.random().toString(36).substring(2, 9),
          city: '',
          location: '',
          serviceTitle: '',
          startTime: '',
          endTime: ''
        }
      ]
    }));
  };

  const removeDestination = (destIdx: number) => {
    setTripDetails((prev: any) => {
      const currentDests = prev.destinations || [];
      if (currentDests.length <= 1) return prev;
      return {
        ...prev,
        destinations: currentDests.filter((_: any, idx: number) => idx !== destIdx)
      };
    });
  };

  const updateDestination = (destIdx: number, field: string, value: any) => {
    setTripDetails((prev: any) => {
      const currentDests = [...(prev.destinations || [])];
      if (!currentDests[destIdx]) return prev;
      currentDests[destIdx] = {
        ...currentDests[destIdx],
        [field]: value
      };
      return {
        ...prev,
        destinations: currentDests
      };
    });
  };

  const [selectedMusicians, setSelectedMusicians] = useState<string[]>([]);
  const [serviceChief, setServiceChief] = useState<string>('');
  const [repertoire, setRepertoire] = useState('');
  const [signerSelection, setSignerSelection] = useState<string>('');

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

  // Expediente Administrativo
  const [expediente, setExpediente] = useState({
    referencia: '',
    regenteMaestro: '',
    regente: '',
    arquivo: '',
    sargenteacao: '',
    p4FinancasTransporte: '',
    administrativo: [] as string[],
    obra: [] as string[],
    permanencia: [] as string[],
  });

  const toggleMulti = (field: 'administrativo' | 'permanencia' | 'obra', id: string) => {
    setExpediente(prev => ({
      ...prev,
      [field]: prev[field].includes(id)
        ? prev[field].filter((x: string) => x !== id)
        : [...prev[field], id]
    }));
  };

  const getMusicianLabel = (id: string) => {
    const m = musicians.find((x: any) => x.id === id);
    if (!m) return id;
    return m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name || id;
  };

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
    const fetchData = async () => {
      if (!params.id) return;

      try {
        setLoading(true);
        // 1. Fetch Scale Data
        const scaleRef = doc(db, "scales", params.id as string);
        const scaleSnap = await getDoc(scaleRef);

        if (scaleSnap.exists()) {
          const data = scaleSnap.data();
          setFormData({
            title: data.title || '',
            date: data.date || '',
            departureTime: data.departureTime || '',
            startTime: data.startTime || '',
            endTime: data.endTime || '',
            returnTime: data.returnTime || '',
            location: data.location || '',
            uniform: data.uniform?.includes('Especial') ? data.uniform : 'Outros',
            customUniform: data.uniform?.includes('Especial') ? '' : (data.uniform || ''),
            format: ['Ensaio', 'Expediente Administrativo', 'Apresentação local fechado', 'Apresentação local aberto', 'Formatura Militar', 'Viagem'].includes(data.format) ? data.format : 'Outros',
            customFormat: ['Ensaio', 'Expediente Administrativo', 'Apresentação local fechado', 'Apresentação local aberto', 'Formatura Militar', 'Viagem'].includes(data.format) ? '' : (data.format || ''),
            classification: data.classification || 'completa',
          });

          if (data.musicalFormation || data.formation) {
            setMusicalFormation(data.musicalFormation || data.formation || '');
          }
          if (data.tripDetails) {
            setTripDetails(data.tripDetails);
          } else if (data.format === 'Viagem') {
            setTripDetails({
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
            });
          }

          if (data.signer && data.signer.id) {
            setSignerSelection(`${data.signer.id}|${data.signer.title}`);
          } else if (data.expediente?.regenteMaestroId) {
            setSignerSelection(`${data.expediente.regenteMaestroId}|Maestro Chefe da Banda de Música da PMPR`);
          } else if (data.expediente?.regenteId) {
            setSignerSelection(`${data.expediente.regenteId}|Regente Resp. pelo Cmd da Banda de Música da PMPR`);
          }
          if (data.musicians) {
            const prevIds = data.musicians.map((m: any) => m.id);
            setSelectedMusicians(prevIds);
            setPreviousMusicianIds(prevIds);
          }
          if (data.repertoire) setRepertoire(data.repertoire);
          if (data.serviceChief?.id) setServiceChief(data.serviceChief.id);
          if (data.expediente) {
            setExpediente({
              referencia: data.expediente.referencia || '',
              regenteMaestro: data.expediente.regenteMaestroId || '',
              regente: data.expediente.regenteId || '',
              arquivo: data.expediente.arquivoId || '',
              sargenteacao: data.expediente.sargenteacaoId || '',
              p4FinancasTransporte: data.expediente.p4FinancasTransporteId || '',
              administrativo: (data.expediente.administrativo || []).map((x: any) => typeof x === 'object' ? x.id : x),
              obra: (data.expediente.obra || []).map((x: any) => typeof x === 'object' ? x.id : x),
              permanencia: (data.expediente.permanencia || []).map((x: any) => typeof x === 'object' ? x.id : x),
            });
          }
        } else {
          setError("Escala não encontrada.");
        }

        // 2. Fetch Recent Scales (Suggestions)
        const qRecent = query(collection(db, "scales"), orderBy("createdAt", "desc"), limit(5));
        const recentSnapshot = await getDocs(qRecent);
        setRecentScales(recentSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));

        // 3. Fetch All Musicians
        const qMusicians = query(collection(db, "profiles"), orderBy("name", "asc"));
        const musiciansSnapshot = await getDocs(qMusicians);
        setMusicians(musiciansSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).sort(sortByRankThenName));

      } catch (err: any) {
        handleFirestoreError(err, OperationType.GET, `scales/${params.id}`);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [params.id]);

  const applySuggestion = (musicians: any[]) => {
    if (!musicians) return;
    const ids = musicians.map(m => m.id);
    const isAlreadyApplied = ids.length === selectedMusicians.length &&
      ids.every(id => selectedMusicians.includes(id));
    setSelectedMusicians(isAlreadyApplied ? [] : ids);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const [existingDateScales, setExistingDateScales] = useState<any[]>([]);
  const [authorizedDuplicateIds, setAuthorizedDuplicateIds] = useState<string[]>([]);

  useEffect(() => {
    setAuthorizedDuplicateIds([]);
    if (!formData.date) {
      setExistingDateScales([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const q = query(collection(db, "scales"), where("date", "==", formData.date));
        const snap = await getDocs(q);
        if (cancelled) return;
        const list = snap.docs
          .filter(d => d.id !== params.id)
          .map(d => ({ id: d.id, ...d.data() }))
          .filter((d: any) => !d.isForecast && d.classification !== 'folga');
        setExistingDateScales(list);
      } catch (err) {
        console.warn("Erro ao consultar escalas existentes na data:", err);
      }
    })();
    return () => { cancelled = true; };
  }, [formData.date, params.id]);

  const timesOverlapEdit = (aStart: string, aEnd: string, bStart: string, bEnd: string) => {
    if (!aStart || !bStart) return false;
    if (aStart === bStart) return true;
    const rA = buildRange(aStart, aEnd);
    const rB = buildRange(bStart, bEnd);
    if (rA.start === null || rB.start === null) return false;
    const endA = rA.end ?? rA.start + 1;
    const endB = rB.end ?? rB.start + 1;
    return rA.start < endB && rB.start < endA;
  };

  const findScaleConflictForMusician = (uid: string): string | null => {
    const curStart = formData.departureTime || formData.startTime || '';
    const curEnd = formData.returnTime || formData.endTime || '';
    for (const s of existingDateScales) {
      const sStart = s.departureTime || s.startTime || s.time || '';
      const sEnd = s.returnTime || s.endTime || '';
      if (!timesOverlapEdit(curStart, curEnd, sStart, sEnd)) continue;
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

  const handleMusicianToggle = (id: string) => {
    const musician = musicians.find(m => m.id === id);
    if (musician && !isMusicianAvailable(musician, formData.date)) {
      return;
    }
    if (!selectedMusicians.includes(id)) {
      const conflictTitle = findScaleConflictForMusician(id);
      if (conflictTitle) {
        const name = musician ? `${musician.rank || ''} ${musician.war_name || musician.name || ''}`.trim() : 'Militar';
        const allowed = window.confirm(
          `Atenção! ${name} já está escalado em "${conflictTitle}" no mesmo horário.\n\nDeseja autorizar e duplicar o nome deste militar nesta escala mesmo assim?`
        );
        if (!allowed) return;
        setAuthorizedDuplicateIds(prev => (prev.includes(id) ? prev : [...prev, id]));
      }
    }
    setSelectedMusicians(prev =>
      prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]
    );
  };

  const handleUpdateScale = async () => {
    if (formData.classification === 'folga') {
      if (!formData.date) {
        setError("Preencha a Data.");
        return;
      }
      setSaving(true);
      setError(null);
      try {
        const scaleRef = doc(db, "scales", params.id as string);
        await updateDoc(scaleRef, {
          title: 'FOLGA',
          date: formData.date,
          format: 'Folga',
          classification: 'folga',
          musicians: [],
          serviceChief: null,
          expediente: null,
          repertoire: '',
          updatedAt: serverTimestamp()
        });

        // Registro de Auditoria
        try {
          const currentUser = auth.currentUser;
          if (currentUser) {
            const adminSnap = await getDoc(doc(db, 'profiles', currentUser.uid));
            const adminData = adminSnap.data();
            const adminName = adminData?.war_name || adminData?.name || currentUser.email || 'Admin';

            await addDoc(collection(db, "audit_logs"), {
              userId: currentUser.uid,
              userName: adminName,
              action: 'update',
              entityId: params.id as string,
              entityTitle: 'FOLGA',
              timestamp: serverTimestamp()
            });
          }
        } catch (auditErr) {
          console.error("Erro ao registrar log de auditoria:", auditErr);
        }

        setSuccess(true);
        setTimeout(() => {
          router.push('/admin/scales');
        }, 2000);
      } catch (err: any) {
        console.error(err);
        setError("Erro ao atualizar: " + (err.message || err.toString()));
      } finally {
        setSaving(false);
      }
      return;
    }

    const isReducedFormat = formData.format === 'Ensaio' || formData.format === 'Expediente Administrativo' || formData.format === 'Viagem';
    if (formData.classification !== 'provisoria') {
      if (!formData.title || !formData.date) {
        setError("Preencha ao menos o Nome e Data da escala.");
        return;
      }
      if (formData.format === 'Viagem') {
        if (!tripDetails.departureFromCuritiba && !formData.departureTime) {
          setError("Preencha ao menos o horário de Saída de Curitiba.");
          return;
        }
      } else if (!isReducedFormat && !formData.departureTime) {
        setError("Preencha ao menos o Nome, Data e Horário de Saída.");
        return;
      } else if (isReducedFormat && !formData.startTime) {
        setError("Preencha ao menos o Nome, Data e Início Previsto.");
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      const musiciansData = musicians.filter(m => selectedMusicians.includes(m.id));
      const finalUniform = formData.uniform === 'Outros' ? formData.customUniform : formData.uniform;
      const finalFormat = formData.format === 'Outros' ? formData.customFormat : formData.format;

      const isViagem = finalFormat === 'Viagem';
      const depTime = isViagem ? (tripDetails.departureFromCuritiba || formData.departureTime) : formData.departureTime;
      const sTime = isViagem ? (tripDetails.destinations?.[0]?.startTime || tripDetails.arrivalAtDestination || depTime || formData.startTime) : formData.startTime;
      const eTime = isViagem ? (tripDetails.destinations?.[tripDetails.destinations.length - 1]?.endTime || formData.endTime || tripDetails.returnToCuritiba) : formData.endTime;
      const retTime = isViagem ? (tripDetails.returnToCuritiba || formData.returnTime) : formData.returnTime;
      const loc = isViagem && tripDetails.destinations?.length
        ? tripDetails.destinations.map((d: any) => [d.city, d.location].filter(Boolean).join(' - ')).filter(Boolean).join(' | ') || formData.location
        : formData.location;

      const scaleRef = doc(db, "scales", params.id as string);

      const chiefData = serviceChief
        ? musicians.find((m: any) => m.id === serviceChief) || null
        : null;

      // 1.5 Verificar conflitos de horário
      const schedules: { uid: string, title: string, startTime: string, endTime: string, scaleId: string }[] = [];
      const existingScalesQ = query(collection(db, "scales"), where("date", "==", formData.date));
      const existingSnap = await getDocs(existingScalesQ);
      existingSnap.forEach(docSnap => {
        if (docSnap.id === params.id) return; // Ignora a escala atual que está sendo editada
        const d = docSnap.data();
        if (d.isForecast || d.classification === 'folga') return;
        const sTime = d.departureTime || d.startTime || d.time || '';
        const eTime = d.returnTime || d.endTime || '';
        if (!sTime) return;
        const addUid = (uid: string | null | undefined) => { if (uid) schedules.push({ uid, title: d.title || d.format || 'Serviço', startTime: sTime, endTime: eTime, scaleId: docSnap.id }); };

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

      const currentScaleUids: string[] = [];
      const addCurrentUid = (uid: string | null | undefined) => { if (uid) currentScaleUids.push(uid); };
      addCurrentUid(chiefData?.id);
      musiciansData.forEach((m: any) => addCurrentUid(m.id));
      addCurrentUid(expediente.regenteMaestro);
      addCurrentUid(expediente.regente);
      addCurrentUid(expediente.arquivo);
      addCurrentUid(expediente.sargenteacao);
      addCurrentUid(expediente.p4FinancasTransporte);
      expediente.administrativo.forEach((id: string) => addCurrentUid(id));
      expediente.obra.forEach((id: string) => addCurrentUid(id));
      expediente.permanencia.forEach((id: string) => addCurrentUid(id));

      const curStart = formData.departureTime || formData.startTime || '';
      const curEnd = formData.returnTime || formData.endTime || '';
      const conflicts: string[] = [];
      for (const uid of currentScaleUids) {
        if (authorizedDuplicateIds.includes(uid)) continue;
        const existingConflict = schedules.find(
          s => s.uid === uid && timesOverlapEdit(s.startTime, s.endTime, curStart, curEnd)
        );
        if (existingConflict) {
          const m = musicians.find((mx: any) => mx.id === uid);
          const name = m ? (m.war_name || m.name) : 'Militar';
          const conflictStr = `- ${name} (em "${existingConflict.title}")`;
          if (!conflicts.includes(conflictStr)) conflicts.push(conflictStr);
        }
      }

      if (conflicts.length > 0) {
        const confirmMsg = `Atenção! O(s) usuário(s) já tem uma escala de serviço nessa mesma data e horário:\n\n${conflicts.join('\n')}\n\nDeseja autorizar e duplicar o(s) nome(s) mesmo assim?`;
        if (!window.confirm(confirmMsg)) {
          setSaving(false);
          return;
        }
      }

      let signerData: any = null;
      if (signerSelection) {
        const [signerId, signerTitle] = signerSelection.split('|');
        const signerMusician = musicians.find((m: any) => m.id === signerId);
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

      await updateDoc(scaleRef, {
        ...formData,
        departureTime: depTime || '',
        startTime: sTime || '',
        endTime: eTime || '',
        returnTime: retTime || '',
        location: loc || '',
        musicalFormation: musicalFormation || '',
        tripDetails: isViagem ? tripDetails : null,
        uniform: finalUniform,
        format: finalFormat,
        classification: formData.classification,
        signer: signerData,
        musicians: musiciansData,
        serviceChief: chiefData
          ? { id: chiefData.id, name: chiefData.name || '', war_name: chiefData.war_name || '', rank: chiefData.rank || '' }
          : null,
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
          permanencia: expediente.permanencia.map(id => ({ id, label: getMusicianLabel(id) })),
        },
        repertoire,
        updatedAt: serverTimestamp()
      });

      // Registro de Auditoria
      try {
        const currentUser = auth.currentUser;
        if (currentUser) {
          const adminSnap = await getDoc(doc(db, 'profiles', currentUser.uid));
          const adminData = adminSnap.data();
          const adminName = adminData?.war_name || adminData?.name || currentUser.email || 'Admin';

          await addDoc(collection(db, "audit_logs"), {
            userId: currentUser.uid,
            userName: adminName,
            action: 'update',
            entityId: params.id as string,
            entityTitle: formData.title,
            timestamp: serverTimestamp()
          });
        }
      } catch (auditErr) {
        console.error("Erro ao registrar log de auditoria:", auditErr);
      }

      // Disparar notificações para todos os envolvidos na escala (atualizados)
      const allNotifiedIds = new Set([
        ...selectedMusicians,
        ...(serviceChief ? [serviceChief] : []),
        ...(expediente.regenteMaestro ? [expediente.regenteMaestro] : []),
        ...(expediente.regente ? [expediente.regente] : []),
        ...(expediente.arquivo ? [expediente.arquivo] : []),
        ...(expediente.sargenteacao ? [expediente.sargenteacao] : []),
        ...(expediente.p4FinancasTransporte ? [expediente.p4FinancasTransporte] : []),
        ...expediente.administrativo,
        ...expediente.obra,
        ...expediente.permanencia
      ]);

      const uniqueNotifiedIds = Array.from(allNotifiedIds).filter(id => !!id);

      if (uniqueNotifiedIds.length > 0) {
        // Busca notificações existentes para evitar criar documentos duplicados
        const existingNotifsQ = query(
          collection(db, 'notifications'),
          where('scaleId', '==', params.id as string)
        );
        const existingSnap = await getDocs(existingNotifsQ);
        const existingByUser: Record<string, string> = {};
        existingSnap.docs.forEach(d => {
          const data = d.data();
          if (data.userId && !data.read) {
            existingByUser[data.userId] = d.id;
          }
        });

        const isCurrentExp = isExpedienteScale(formData.title || formData.format);
        const sTime = formData.startTime || formData.departureTime || '';
        const eTime = formData.endTime || formData.returnTime || '';

        const batchNotification = writeBatch(db);
        uniqueNotifiedIds.forEach((uid: any) => {
          if (existingByUser[uid]) {
            batchNotification.update(doc(db, 'notifications', existingByUser[uid]), {
              scaleTitle: formData.title,
              scaleDate: formData.date,
              scaleStartTime: sTime,
              scaleEndTime: eTime,
              format: formData.format || '',
            });
          } else {
            const notifRef = doc(collection(db, 'notifications'));
            batchNotification.set(notifRef, {
              userId: uid,
              scaleId: params.id,
              scaleTitle: formData.title,
              scaleDate: formData.date,
              scaleStartTime: sTime,
              scaleEndTime: eTime,
              format: formData.format || '',
              read: false,
              confirmedAt: null,
              createdAt: serverTimestamp()
            });
          }
        });
        await batchNotification.commit();

        // Se for uma escala específica (não expediente), remove notificações de rotina administrativa
        // para os mesmos usuários que já estão nesta escala no mesmo dia e horário
        if (!isCurrentExp) {
          for (const uid of uniqueNotifiedIds) {
            try {
              const oldExpQ = query(
                collection(db, 'notifications'),
                where('userId', '==', uid),
                where('scaleDate', '==', formData.date),
                where('read', '==', false)
              );
              const oldSnap = await getDocs(oldExpQ);
              const toDelete: string[] = [];
              oldSnap.docs.forEach(oldDoc => {
                const oldData = oldDoc.data();
                if (oldDoc.id !== params.id && isExpedienteScale(oldData.scaleTitle || oldData.format)) {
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

        // Disparar Notificações Push (Mobile)
        try {
          console.log('Solicitando envio de atualização de notificações push via API...');
          fetch('/api/notifications/push', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userIds: uniqueNotifiedIds,
              title: 'Banda de Música PMPR',
              scaleId: params.id
            })
          })
            .then(async (res) => {
              const data = await res.json();
              console.log('Resposta da API de Push:', data);
            })
            .catch(err => console.error('Erro de rede ao enviar push:', err));
        } catch (pushErr) {
          console.error("Erro ao preparar envio de notificações push:", pushErr);
        }
      }


      setSuccess(true);
      setTimeout(() => {
        router.push('/admin/scales');
      }, 2000);
    } catch (err: any) {
      console.error(err);
      setError("Erro ao atualizar: " + (err.message || err.toString()));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-background-light dark:bg-background-dark min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="bg-background-light dark:bg-background-dark font-sans min-h-screen flex flex-col items-center justify-center">
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center justify-center p-6 text-center max-w-md">
          <div className="size-24 bg-green-100 dark:bg-green-900/30 text-green-500 rounded-full flex items-center justify-center mb-6 ring-8 ring-green-50 dark:ring-green-900/10">
            <span className="material-symbols-outlined text-[48px]">check_circle</span>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">Escala Atualizada!</h2>
          <p className="text-gray-500 dark:text-gray-400 leading-relaxed mb-10">
            A escala <strong className="text-gray-700 dark:text-gray-300">{formData.title}</strong> foi atualizada com sucesso.
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="bg-transparent font-sans flex flex-col items-center lg:items-stretch w-full">
      <div className="relative w-full max-w-md lg:max-w-none bg-background-light dark:bg-[#121620]/90 backdrop-blur-xl lg:rounded-3xl lg:border lg:border-white/10 flex flex-col h-full min-h-screen lg:min-h-0 shadow-2xl">
        <header className="sticky top-0 z-20 bg-background-light/95 dark:bg-[#121620]/95 backdrop-blur-md px-4 lg:px-6 py-3.5 flex items-center justify-between border-b border-gray-200 dark:border-white/10 lg:rounded-t-3xl">
          <Link href="/admin/scales">
            <button className="flex items-center justify-center p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-900 dark:text-white">
              <span className="material-symbols-outlined">close</span>
            </button>
          </Link>
          <h1 className="text-lg font-bold text-gray-900 dark:text-white flex-1 text-center pr-10">Editar Escala</h1>
        </header>

        <main className="flex-1 p-6 flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">Editar Escala de Serviço</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 leading-relaxed">Altere os detalhes ou o efetivo escalado.</p>
          </div>

          {error && (
            <div className="bg-red-50 text-red-600 p-3 rounded-xl border border-red-100 text-sm font-semibold">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-5">
            {/* Bloco 2: Cronograma (AGORA PRIMEIRO) */}
            <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-100 dark:border-gray-800 flex flex-col gap-4 shadow-sm">
              <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Cronograma</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="flex flex-col gap-2">
                  <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Data</span>
                  <input
                    name="date" type="date" value={formData.date} onChange={handleChange}
                    className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                  />
                </label>

                <label className="flex flex-col gap-2">
                  <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Formato</span>
                  <div className="relative">
                    <select
                      name="format" value={formData.format} onChange={handleChange}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all"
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
                      <span className="material-symbols-outlined text-[20px]">expand_more</span>
                    </div>
                  </div>
                </label>

                <label className="flex flex-col gap-2">
                  <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Formação Musical</span>
                  <input
                    type="text"
                    name="musicalFormation"
                    value={musicalFormation}
                    onChange={e => setMusicalFormation(e.target.value)}
                    placeholder="Ex: Banda Completa, Quarteto de Saxofones, etc."
                    className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                  />
                </label>

                <label className="flex flex-col gap-2">
                  <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Tipo de Escala</span>
                  <div className="relative">
                    <select
                      name="classification" value={formData.classification} onChange={handleChange}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all"
                    >
                      <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="completa">Escala Completa</option>
                      <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="provisoria">Escala Provisória</option>
                      <option className="text-gray-900 bg-white dark:bg-gray-800 dark:text-white" value="folga">FOLGA</option>
                    </select>
                    <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400">
                      <span className="material-symbols-outlined text-[20px]">expand_more</span>
                    </div>
                  </div>
                </label>
              </div>

              {formData.classification !== 'folga' && (
                <label className="flex flex-col gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[18px] text-primary">draw</span>
                      Responsável por Assinar a Escala (PDF)
                    </span>
                    <span className="text-[10px] text-gray-400 font-semibold uppercase">Assinatura Eletrônica</span>
                  </div>
                  <div className="relative">
                    <select
                      value={signerSelection}
                      onChange={e => setSignerSelection(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all appearance-none"
                    >
                      <option value="">— Selecione o Responsável pela Assinatura —</option>
                      {signerOptions.map(opt => (
                        <option key={opt.key} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400">
                      <span className="material-symbols-outlined text-[20px]">expand_more</span>
                    </div>
                  </div>
                </label>
              )}

              {formData.classification !== 'folga' && formData.format === 'Outros' && (
                <motion.label initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-2">
                  <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Descreva o Formato</span>
                  <input
                    name="customFormat" value={formData.customFormat} onChange={handleChange}
                    className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                  />
                </motion.label>
              )}

              {formData.format === 'Viagem' ? (
                <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 flex flex-col gap-4">
                  <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-400 font-bold text-sm uppercase tracking-wider">
                    <span className="material-symbols-outlined text-[18px]">flight_takeoff</span>
                    Dados da Viagem
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-bold text-gray-600 dark:text-gray-400 uppercase">Saída de Curitiba</span>
                      <input
                        type="time"
                        value={tripDetails?.departureFromCuritiba || formData.departureTime || ''}
                        onChange={e => {
                          setTripDetails((prev: any) => ({ ...prev, departureFromCuritiba: e.target.value }));
                          setFormData(prev => ({ ...prev, departureTime: e.target.value }));
                        }}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2.5 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-xs font-bold text-gray-600 dark:text-gray-400 uppercase">Chegada ao Destino</span>
                      <input
                        type="time"
                        value={tripDetails?.arrivalAtDestination || ''}
                        onChange={e => setTripDetails((prev: any) => ({ ...prev, arrivalAtDestination: e.target.value }))}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2.5 text-sm"
                      />
                    </label>
                  </div>

                  {/* Lista de destinos */}
                  <div className="flex flex-col gap-3">
                    <span className="text-xs font-bold text-gray-600 dark:text-gray-400 uppercase">Serviço(s) no Destino</span>
                    {(tripDetails?.destinations || []).map((dest: any, dIdx: number) => (
                      <div key={dest.id || dIdx} className="p-3.5 bg-white dark:bg-gray-800/90 rounded-xl border border-indigo-100 dark:border-indigo-900/30 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                            Cidade / Serviço {dIdx + 1}
                          </span>
                          {(tripDetails?.destinations?.length || 0) > 1 && (
                            <button
                              type="button"
                              onClick={() => removeDestination(dIdx)}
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
                            onChange={e => updateDestination(dIdx, 'city', e.target.value)}
                            className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs bg-gray-50 dark:bg-gray-900"
                          />
                          <input
                            type="text"
                            placeholder="Local (ex: Praça Central, Teatro Ópera)"
                            value={dest.location || ''}
                            onChange={e => updateDestination(dIdx, 'location', e.target.value)}
                            className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs bg-gray-50 dark:bg-gray-900"
                          />
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <input
                            type="text"
                            placeholder="Título do serviço (opcional)"
                            value={dest.serviceTitle || ''}
                            onChange={e => updateDestination(dIdx, 'serviceTitle', e.target.value)}
                            className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 text-xs bg-gray-50 dark:bg-gray-900 md:col-span-1"
                          />
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-gray-500 font-semibold">Início:</span>
                            <input
                              type="time"
                              value={dest.startTime || ''}
                              onChange={e => updateDestination(dIdx, 'startTime', e.target.value)}
                              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2 py-1.5 text-xs bg-gray-50 dark:bg-gray-900"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-gray-500 font-semibold">Término:</span>
                            <input
                              type="time"
                              value={dest.endTime || ''}
                              onChange={e => updateDestination(dIdx, 'endTime', e.target.value)}
                              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2 py-1.5 text-xs bg-gray-50 dark:bg-gray-900"
                            />
                          </div>
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={addDestination}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-100/60 dark:bg-indigo-900/30 hover:bg-indigo-100 rounded-xl transition-colors border border-dashed border-indigo-300 dark:border-indigo-700"
                    >
                      <span className="material-symbols-outlined text-[16px]">add_location_alt</span>
                      + Adicionar outra cidade / serviço no destino
                    </button>
                  </div>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-bold text-gray-600 dark:text-gray-400 uppercase">Previsão de Retorno para Curitiba</span>
                    <input
                      type="time"
                      value={tripDetails?.returnToCuritiba || formData.returnTime || ''}
                      onChange={e => {
                        setTripDetails((prev: any) => ({ ...prev, returnToCuritiba: e.target.value }));
                        setFormData(prev => ({ ...prev, returnTime: e.target.value }));
                      }}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2.5 text-sm"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {formData.format !== 'Ensaio' && formData.format !== 'Expediente Administrativo' && (
                    <motion.label initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Saída da BM</span>
                      <input
                        name="departureTime" type="time" value={formData.departureTime} onChange={handleChange}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-amber-50 dark:bg-amber-900/10 px-3 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                      />
                    </motion.label>
                  )}
                  <label className={`flex flex-col gap-2 ${(formData.format === 'Ensaio' || formData.format === 'Expediente Administrativo') ? 'col-span-2' : ''}`}>
                    <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Início Previsto</span>
                    <input
                      name="startTime" type="time" value={formData.startTime} onChange={handleChange}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                    />
                  </label>
                  <label className="flex flex-col gap-2">
                    <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Término Previsto</span>
                    <input
                      name="endTime" type="time" value={formData.endTime} onChange={handleChange}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-3 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                    />
                  </label>
                  {formData.format !== 'Ensaio' && formData.format !== 'Expediente Administrativo' && (
                    <motion.label initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Retorno Previsto</span>
                      <input
                        name="returnTime" type="time" value={formData.returnTime} onChange={handleChange}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-blue-50 dark:bg-blue-900/10 px-3 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                      />
                    </motion.label>
                  )}
                </div>
              )}
            </div>

            {formData.classification !== 'folga' && (
              <>
                {/* Bloco 0: Expediente Administrativo */}
                <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-blue-100 dark:border-blue-900/30 flex flex-col gap-4 shadow-sm">
                  {/* Referência */}
                  <label className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Referência</span>
                      <button
                        type="button"
                        onClick={() => setExpediente(prev => ({ ...prev, referencia: 'Determinação do Sr. Maestro Chefe da Banda de Música.' }))}
                        className="text-[10px] font-bold text-primary bg-primary/5 hover:bg-primary/10 px-2 py-1 rounded-lg transition-colors"
                      >
                        Usar padrão do Maestro
                      </button>
                    </div>
                    <input type="text" value={expediente.referencia}
                      onChange={e => setExpediente(prev => ({ ...prev, referencia: e.target.value }))}
                      className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                      placeholder="Ex: Of. nº 123/2026 - CBPMPR" />
                  </label>

                  {/* Cargos em Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {/* Maestro Chefe */}
                    {(() => {
                      const opts = musicians.filter((m: any) => (m.instrument || '').toLowerCase() === 'comandante da banda de música');
                      return (
                        <label className="flex flex-col gap-2">
                          <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Maestro Chefe</span>
                          <div className="relative">
                            <select value={expediente.regenteMaestro}
                              onChange={e => {
                                const m = musicians.find((x: any) => x.id === e.target.value);
                                if (m && !isMusicianAvailable(m, formData.date)) return;
                                setExpediente(prev => ({ ...prev, regenteMaestro: e.target.value }));
                              }}
                              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                              <option value="">— Selecione —</option>
                              {opts.map((m: any) => {
                                const available = isMusicianAvailable(m, formData.date);
                                const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                                return <option key={m.id} value={m.id} disabled={!available}>{available ? label : `🔒 ${label} [${m.militaryStatus}]`}</option>;
                              })}
                            </select>
                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                          </div>
                        </label>
                      );
                    })()}

                    {/* Regente */}
                    {(() => {
                      const opts = musicians.filter((m: any) => (m.instrument || '').toLowerCase() === 'subcomandante da banda de música');
                      return (
                        <label className="flex flex-col gap-2">
                          <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Regente</span>
                          <div className="relative">
                            <select value={expediente.regente}
                              onChange={e => {
                                const m = musicians.find((x: any) => x.id === e.target.value);
                                if (m && !isMusicianAvailable(m, formData.date)) return;
                                setExpediente(prev => ({ ...prev, regente: e.target.value }));
                              }}
                              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                              <option value="">— Selecione (Opcional) —</option>
                              {opts.map((m: any) => {
                                const available = isMusicianAvailable(m, formData.date);
                                const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                                return <option key={m.id} value={m.id} disabled={!available}>{available ? label : `🔒 ${label} [${m.militaryStatus}]`}</option>;
                              })}
                            </select>
                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                          </div>
                        </label>
                      );
                    })()}

                    {/* Arquivo */}
                    {(() => {
                      const opts = musicians.filter(isAdminFunction);
                      return (
                        <label className="flex flex-col gap-2">
                          <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Arquivo</span>
                          <div className="relative">
                            <select value={expediente.arquivo}
                              onChange={e => {
                                const m = musicians.find((x: any) => x.id === e.target.value);
                                if (m && !isMusicianAvailable(m, formData.date)) return;
                                setExpediente(prev => ({ ...prev, arquivo: e.target.value }));
                              }}
                              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                              <option value="">— Selecione —</option>
                              {opts.map((m: any) => {
                                const available = isMusicianAvailable(m, formData.date);
                                const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                                return <option key={m.id} value={m.id} disabled={!available}>{available ? label : `🔒 ${label} [${m.militaryStatus}]`}</option>;
                              })}
                            </select>
                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                          </div>
                        </label>
                      );
                    })()}

                    {/* Sargenteação */}
                    {(() => {
                      const opts = musicians.filter(isAdminFunction);
                      return (
                        <label className="flex flex-col gap-2">
                          <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Sargenteação</span>
                          <div className="relative">
                            <select value={expediente.sargenteacao}
                              onChange={e => {
                                const m = musicians.find((x: any) => x.id === e.target.value);
                                if (m && !isMusicianAvailable(m, formData.date)) return;
                                setExpediente(prev => ({ ...prev, sargenteacao: e.target.value }));
                              }}
                              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                              <option value="">— Selecione —</option>
                              {opts.map((m: any) => {
                                const available = isMusicianAvailable(m, formData.date);
                                const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                                return <option key={m.id} value={m.id} disabled={!available}>{available ? label : `🔒 ${label} [${m.militaryStatus}]`}</option>;
                              })}
                            </select>
                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                          </div>
                        </label>
                      );
                    })()}

                    {/* P4 / Finanças / Transporte */}
                    {(() => {
                      const opts = musicians.filter(isAdminFunction);
                      return (
                        <label className="flex flex-col gap-2">
                          <span className="text-sm font-bold text-gray-700 dark:text-gray-300">P4 / Finanças / Transporte</span>
                          <div className="relative">
                            <select value={expediente.p4FinancasTransporte}
                              onChange={e => {
                                const m = musicians.find((x: any) => x.id === e.target.value);
                                if (m && !isMusicianAvailable(m, formData.date)) return;
                                setExpediente(prev => ({ ...prev, p4FinancasTransporte: e.target.value }));
                              }}
                              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                              <option value="">— Selecione —</option>
                              {opts.map((m: any) => {
                                const available = isMusicianAvailable(m, formData.date);
                                const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                                return <option key={m.id} value={m.id} disabled={!available}>{available ? label : `🔒 ${label} [${m.militaryStatus}]`}</option>;
                              })}
                            </select>
                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                          </div>
                        </label>
                      );
                    })()}
                  </div>

                  {/* Seleção Múltipla em Grid de 3 Colunas no Desktop */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-blue-50 dark:border-blue-900/20">
                    {/* Administrativo — múltipla seleção */}
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">
                        Administrativo
                        {expediente.administrativo.length > 0 && (
                          <span className="ml-2 text-[10px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">{expediente.administrativo.length} sel.</span>
                        )}
                      </span>
                      {expediente.administrativo.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-1">
                          {expediente.administrativo.map(id => (
                            <span key={id} className="inline-flex items-center gap-1 text-xs bg-primary/10 text-primary border border-primary/20 rounded-full px-2.5 py-0.5 font-medium">
                              {getMusicianLabel(id)}
                              <button type="button" onClick={() => toggleMulti('administrativo', id)} className="ml-0.5 hover:text-red-500 transition-colors">
                                <span className="material-symbols-outlined text-[12px]">close</span>
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 max-h-[160px] overflow-y-auto no-scrollbar divide-y divide-gray-100 dark:divide-gray-700">
                        {musicians.map((m: any) => {
                          const available = isMusicianAvailable(m, formData.date);
                          const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                          const checked = expediente.administrativo.includes(m.id);
                          return (
                            <label key={m.id} className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${!available ? 'opacity-50 cursor-not-allowed bg-gray-100 dark:bg-gray-800/40' :
                                checked ? 'bg-primary/5 cursor-pointer' : 'hover:bg-gray-100 dark:hover:bg-gray-700/50 cursor-pointer'
                              }`}>
                              <input type="checkbox" checked={checked} disabled={!available} onChange={() => { if (available) toggleMulti('administrativo', m.id); }} className="size-4 rounded border-gray-300 text-primary focus:ring-primary disabled:opacity-50" />
                              <span className={`text-sm font-medium ${checked ? 'text-primary' : 'text-gray-900 dark:text-white'}`}>{label}</span>
                              {!available && <MilitaryStatusBadge status={m.militaryStatus} size="xs" />}
                              <span className="ml-auto text-[10px] text-gray-400 uppercase">{m.instrument}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Obra — múltipla seleção */}
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">
                        Obra
                        {expediente.obra.length > 0 && (
                          <span className="ml-2 text-[10px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">{expediente.obra.length} sel.</span>
                        )}
                      </span>
                      {expediente.obra.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-1">
                          {expediente.obra.map(id => (
                            <span key={id} className="inline-flex items-center gap-1 text-xs bg-primary/10 text-primary border border-primary/20 rounded-full px-2.5 py-0.5 font-medium">
                              {getMusicianLabel(id)}
                              <button type="button" onClick={() => toggleMulti('obra', id)} className="ml-0.5 hover:text-red-500 transition-colors">
                                <span className="material-symbols-outlined text-[12px]">close</span>
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 max-h-[160px] overflow-y-auto no-scrollbar divide-y divide-gray-100 dark:divide-gray-700">
                        {musicians.map((m: any) => {
                          const available = isMusicianAvailable(m, formData.date);
                          const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                          const checked = expediente.obra.includes(m.id);
                          return (
                            <label key={m.id} className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${!available ? 'opacity-50 cursor-not-allowed bg-gray-100 dark:bg-gray-800/40' :
                                checked ? 'bg-primary/5 cursor-pointer' : 'hover:bg-gray-100 dark:hover:bg-gray-700/50 cursor-pointer'
                              }`}>
                              <input type="checkbox" checked={checked} disabled={!available} onChange={() => { if (available) toggleMulti('obra', m.id); }} className="size-4 rounded border-gray-300 text-primary focus:ring-primary disabled:opacity-50" />
                              <span className={`text-sm font-medium ${checked ? 'text-primary' : 'text-gray-900 dark:text-white'}`}>{label}</span>
                              {!available && <MilitaryStatusBadge status={m.militaryStatus} size="xs" />}
                              <span className="ml-auto text-[10px] text-gray-400 uppercase">{m.instrument}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Permanência — múltipla seleção */}
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">
                        Permanência
                        {expediente.permanencia.length > 0 && (
                          <span className="ml-2 text-[10px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">{expediente.permanencia.length} sel.</span>
                        )}
                      </span>
                      {expediente.permanencia.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-1">
                          {expediente.permanencia.map(id => (
                            <span key={id} className="inline-flex items-center gap-1 text-xs bg-primary/10 text-primary border border-primary/20 rounded-full px-2.5 py-0.5 font-medium">
                              {getMusicianLabel(id)}
                              <button type="button" onClick={() => toggleMulti('permanencia', id)} className="ml-0.5 hover:text-red-500 transition-colors">
                                <span className="material-symbols-outlined text-[12px]">close</span>
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 max-h-[160px] overflow-y-auto no-scrollbar divide-y divide-gray-100 dark:divide-gray-700">
                        {musicians.map((m: any) => {
                          const available = isMusicianAvailable(m, formData.date);
                          const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name;
                          const checked = expediente.permanencia.includes(m.id);
                          return (
                            <label key={m.id} className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${!available ? 'opacity-50 cursor-not-allowed bg-gray-100 dark:bg-gray-800/40' :
                                checked ? 'bg-primary/5 cursor-pointer' : 'hover:bg-gray-100 dark:hover:bg-gray-700/50 cursor-pointer'
                              }`}>
                              <input type="checkbox" checked={checked} disabled={!available} onChange={() => { if (available) toggleMulti('permanencia', m.id); }} className="size-4 rounded border-gray-300 text-primary focus:ring-primary disabled:opacity-50" />
                              <span className={`text-sm font-medium ${checked ? 'text-primary' : 'text-gray-900 dark:text-white'}`}>{label}</span>
                              {!available && <MilitaryStatusBadge status={m.militaryStatus} size="xs" />}
                              <span className="ml-auto text-[10px] text-gray-400 uppercase">{m.instrument}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bloco Detalhes do Evento */}
                <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-100 dark:border-gray-800 flex flex-col gap-4 shadow-sm">
                  {/* Chefe do Serviço */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px] text-amber-500">military_tech</span>
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Chefe do Serviço</span>
                    </div>
                    <div className="relative">
                      <select value={serviceChief}
                        onChange={e => {
                          const newId = e.target.value;
                          setServiceChief(newId);
                          if (newId) setSelectedMusicians(prev => prev.filter(id => id !== newId));
                        }}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all">
                        <option value="">— Selecione o Chefe do Serviço —</option>
                        {musicians
                          .filter((m: any) => isMusicianAvailable(m, formData.date))
                          .map((m: any) => {
                            const label = m.war_name ? `${m.rank || ''} ${m.war_name}`.trim() : m.name || 'Sem nome';
                            return <option key={m.id} value={m.id}>{label}{m.instrument ? ` — ${m.instrument}` : ''}</option>;
                          })}
                      </select>
                      <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400"><span className="material-symbols-outlined">expand_more</span></div>
                    </div>
                  </div>

                  {/* Informações Básicas em Grid no Desktop */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    <label className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Nome do Evento</span>
                      <input
                        name="title" value={formData.title} onChange={handleChange}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                      />
                    </label>

                    <label className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Local do Evento</span>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                          <span className="material-symbols-outlined text-[20px]">location_on</span>
                        </div>
                        <input
                          name="location" value={formData.location} onChange={handleChange}
                          className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 pl-10 pr-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                        />
                      </div>
                    </label>

                    <label className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Uniforme Exigido</span>
                      <div className="relative">
                        <select
                          name="uniform" value={formData.uniform} onChange={handleChange}
                          className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none appearance-none transition-all"
                        >
                          <option>Especial A1-A / A1-B</option>
                          <option>Outros</option>
                        </select>
                        <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-gray-400">
                          <span className="material-symbols-outlined">expand_more</span>
                        </div>
                      </div>
                    </label>
                  </div>

                  {formData.uniform === 'Outros' && (
                    <motion.label initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-2">
                      <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Descreva o Uniforme</span>
                      <input
                        name="customUniform" value={formData.customUniform} onChange={handleChange}
                        className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm focus:ring-2 focus:ring-primary outline-none transition-all"
                      />
                    </motion.label>
                  )}
                </div>


                {/* Bloco 3: Repertório */}
                <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-100 dark:border-gray-800 flex flex-col gap-3 shadow-sm">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px] text-amber-500">queue_music</span>
                    <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Repertório</span>
                    <span className="ml-auto text-[10px] text-gray-400">Uma música por linha</span>
                  </div>
                  <textarea
                    value={repertoire}
                    onChange={(e) => setRepertoire(e.target.value)}
                    rows={5}
                    placeholder={'01. Hino Nacional Brasileiro\n02. Dobrado 220\n03. Canção da PMPR'}
                    className="w-full rounded-xl border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/10 px-4 py-3 text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none resize-none transition-all placeholder:text-gray-400 font-mono leading-relaxed"
                  />
                </div>

                {/* Bloco 4: Efetivo */}
                <div className="flex flex-col gap-3">
                  {recentScales.length > 0 && (
                    <div className="flex flex-col gap-2 mb-2">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest px-1">Sugestões de Efetivo (Recentes)</span>
                      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                        {recentScales.filter(s => s.id !== params.id).map((scale) => (
                          <button
                            key={scale.id}
                            type="button"
                            onClick={() => applySuggestion(scale.musicians)}
                            className="flex-none bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 p-3 rounded-xl flex flex-col gap-1 hover:border-primary/40 transition-all text-left shadow-sm min-w-[140px]"
                          >
                            <span className="text-xs font-bold text-gray-900 dark:text-white line-clamp-1">{scale.title}</span>
                            <div className="flex items-center gap-1 text-[10px] text-gray-500 font-medium lowercase">
                              <span className="material-symbols-outlined text-[12px]">group</span>
                              {scale.musicians?.length || 0} no efetivo
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between px-1">
                    <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Efetivo Escalado ({selectedMusicians.length})</span>
                    <button
                      type="button"
                      onClick={() => setSelectedMusicians([])}
                      className="text-xs font-bold text-primary hover:underline"
                    >
                      Limpar lista
                    </button>
                  </div>
                  <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 divide-y divide-gray-50 dark:divide-gray-800 shadow-sm max-h-[250px] overflow-y-auto no-scrollbar">
                    {musicians.map((musician: any) => {
                      const isAvailable = isMusicianAvailable(musician, formData.date);
                      const isChecked = selectedMusicians.includes(musician.id);
                      const warName = musician.war_name || musician.name || '';
                      const displayName = musician.war_name
                        ? `${musician.rank || ''} ${musician.war_name}`.trim()
                        : musician.name || 'Sem nome';
                      const avatarInitial = warName.charAt(0).toUpperCase() || '?';
                      return (
                        <label
                          key={musician.id}
                          className={`p-4 flex items-center gap-3 transition-colors ${!isAvailable ? 'opacity-50 cursor-not-allowed bg-gray-50 dark:bg-gray-800/20' :
                              isChecked ? 'bg-primary/5 cursor-pointer' : 'hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer'
                            }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={!isAvailable}
                            onChange={() => handleMusicianToggle(musician.id)}
                            className="size-5 rounded border-gray-300 text-primary focus:ring-primary disabled:opacity-50"
                          />
                          <div className="flex-none size-10 rounded-full bg-primary/10 flex items-center justify-center font-black text-sm text-primary dark:bg-primary/20">
                            {avatarInitial}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p className={`text-sm font-bold truncate ${isChecked ? 'text-primary' : 'text-gray-900 dark:text-white'}`}>{displayName}</p>
                              {!isAvailable && (
                                <MilitaryStatusBadge 
                                  status={musician.militaryStatus} 
                                  size="xs" 
                                  className="flex-none"
                                />
                              )}
                            </div>
                            <p className="text-[10px] text-gray-500 font-medium uppercase tracking-wider">{musician.instrument}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

              </>
            )}

          </div>
        </main>

        <footer className="sticky bottom-0 p-4 bg-white dark:bg-background-dark border-t border-gray-100 dark:border-gray-800 z-10 flex justify-center">
          <button
            disabled={saving}
            onClick={handleUpdateScale}
            className="w-full max-w-md lg:max-w-xl h-14 rounded-xl bg-amber-500 text-white font-bold shadow-lg shadow-amber-500/20 hover:bg-amber-600 transition-all active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-70 disabled:active:scale-100"
          >
            {saving ? (
              <span className="material-symbols-outlined animate-spin text-[24px]">progress_activity</span>
            ) : (
              <>
                Salvar Alterações
                <span className="material-symbols-outlined text-[20px]">save</span>
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}
