import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import TopBar from "./components/TopBar";
import InputPanel from "./components/InputPanel";
import ContainerViewport3D from "./components/ContainerViewport3D";
import InspectorPanel from "./components/InspectorPanel";
import BottomDock from "./components/BottomDock";
import AgentChatOverlay from "./components/AgentChatOverlay";
import {
  CONTAINER_SPECS,
  fetchScenarios,
  optimizeCargo,
  revisePlan,
  sendAgentChat,
  submitPlanDecision,
} from "./services/api";

const INITIAL_CHAT_SESSION_ID = `chat-${Date.now()}`;

const FALLBACK_WELCOME = {
  reply:
    "Selamat datang di CargoLens. Sebelum menyusun simulasi 3D, mohon informasikan:\n1. Daftar barang atau skenario uji yang ingin dijalankan (S01-S05 atau upload file JSON/CSV).\n2. Pilihan kontainer target (20GP, 40GP, atau 40HC).\n3. Prioritas khusus seperti penempatan barang rapuh di atas atau pemisahan kategori.",
  quick_replies: [
    "Muat Skenario S01 (Normal)",
    "Uji Skenario S02 (Overload)",
    "Upload File Barang",
    "Bantu Pilihkan Kontainer",
  ],
};

export default function App() {
  const viewportRef = useRef(null);
  const initChatCalledRef = useRef(false);

  const [theme, setTheme] = useState("dark");
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  // Chat-first intake state
  const [chatMode, setChatMode] = useState("centered"); // "centered" | "floating"
  const [chatOpen, setChatOpen] = useState(true);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatQuickReplies, setChatQuickReplies] = useState(
    FALLBACK_WELCOME.quick_replies
  );
  const [chatSending, setChatSending] = useState(false);

  const [scenarios, setScenarios] = useState([]);
  const [scenariosLoading, setScenariosLoading] = useState(true);
  const [scenariosError, setScenariosError] = useState("");
  const [activeScenarioId, setActiveScenarioId] = useState("");
  const [containerType, setContainerType] = useState("20GP");
  const [items, setItems] = useState([]);
  const [rules, setRules] = useState({});
  const [plan, setPlan] = useState(null);
  const [activeTab, setActiveTab] = useState("trace");
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState("");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const loadScenarios = useCallback(async () => {
    setScenariosLoading(true);
    setScenariosError("");
    try {
      const list = await fetchScenarios();
      setScenarios(list);
    } catch (err) {
      setScenariosError(err.message || "Failed to load scenarios.");
    } finally {
      setScenariosLoading(false);
    }
  }, []);

  useEffect(() => {
    loadScenarios();
  }, [loadScenarios]);

  // Fetch opening intake message from backend agent once
  useEffect(() => {
    if (initChatCalledRef.current) return;
    initChatCalledRef.current = true;
    (async () => {
      try {
        const resp = await sendAgentChat({
          session_id: INITIAL_CHAT_SESSION_ID,
          message: "__init__",
          history: [],
          container_type: "20GP",
        });
        setChatMessages([{ role: "assistant", content: resp.reply }]);
        setChatQuickReplies(resp.quick_replies || FALLBACK_WELCOME.quick_replies);
      } catch {
        setChatMessages([{ role: "assistant", content: FALLBACK_WELCOME.reply }]);
        setChatQuickReplies(FALLBACK_WELCOME.quick_replies);
      }
    })();
  }, []);

  const handleSelectScenario = useCallback((scenario) => {
    setActiveScenarioId(scenario.id);
    setContainerType(scenario.container_type || "20GP");
    setItems(scenario.items.map((item) => ({ ...item })));
    setRules(scenario.rules ? { ...scenario.rules } : {});
    setPlan(null);
    setErrorBanner("");
    setActiveTab("trace");
  }, []);

  const handleItemsChange = useCallback((nextItems) => {
    setItems(nextItems);
    setActiveScenarioId("");
    setPlan(null);
    setErrorBanner("");
  }, []);

  const handleContainerTypeChange = useCallback((nextType) => {
    setContainerType(nextType);
    setPlan(null);
    setErrorBanner("");
  }, []);

  const handleOptimize = useCallback(async () => {
    if (items.length === 0) return;
    setIsOptimizing(true);
    setErrorBanner("");
    try {
      const result = await optimizeCargo({
        container_type: containerType,
        items,
        rules,
      });
      setPlan(result);
      if (result.container_spec?.type) {
        setContainerType(result.container_spec.type);
      }
      setRightDrawerOpen(true);
      setActiveTab(result.status === "validation_failed" ? "metrics" : "trace");
    } catch (err) {
      setErrorBanner(err.message || "Optimization request failed.");
    } finally {
      setIsOptimizing(false);
    }
  }, [containerType, items, rules]);

  const handleRevise = useCallback(
    async ({ plan_id, new_container_type, rule_overrides }) => {
      setActionLoading(true);
      setErrorBanner("");
      try {
        const result = await revisePlan({
          plan_id,
          new_container_type,
          rule_overrides,
        });
        setPlan(result);
        if (result.container_spec?.type) {
          setContainerType(result.container_spec.type);
        }
        setRightDrawerOpen(true);
        setActiveTab("trace");
        return result;
      } catch (err) {
        setErrorBanner(err.message || "Plan revision failed.");
        return null;
      } finally {
        setActionLoading(false);
      }
    },
    []
  );

  const handleDecision = useCallback(
    async (action, note) => {
      if (!plan?.plan_id) return;
      setActionLoading(true);
      setErrorBanner("");
      try {
        const result = await submitPlanDecision({
          plan_id: plan.plan_id,
          action,
          note,
        });
        setPlan((prev) =>
          prev
            ? {
                ...prev,
                status: result.status,
                note: result.note,
                decided_at: result.decided_at,
              }
            : prev
        );
      } catch (err) {
        setErrorBanner(err.message || "Failed to record decision.");
      } finally {
        setActionLoading(false);
      }
    },
    [plan?.plan_id]
  );

  const handleChatSend = useCallback(
    async (
      text,
      overrideItems = null,
      overrideContainer = null,
      overridePlanId = undefined
    ) => {
      const effectivePlanId =
        overridePlanId !== undefined ? overridePlanId : plan?.plan_id || null;
      const nextHistory = [...chatMessages, { role: "user", content: text }];
      setChatMessages(nextHistory);
      setChatSending(true);
      setErrorBanner("");

      try {
        const resp = await sendAgentChat({
          session_id: INITIAL_CHAT_SESSION_ID,
          message: text,
          history: nextHistory,
          current_items: overrideItems || (items.length > 0 ? items : null),
          container_type: overrideContainer || containerType,
          active_plan_id: effectivePlanId,
        });

        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: resp.reply },
        ]);
        if (Array.isArray(resp.quick_replies)) {
          setChatQuickReplies(resp.quick_replies);
        }

        // Handle optimization result returned directly from chat intake
        if (resp.optimization_result) {
          const opt = resp.optimization_result;
          setPlan(opt);
          if (resp.selected_scenario_id) {
            setActiveScenarioId(resp.selected_scenario_id);
          }
          if (Array.isArray(resp.selected_items)) {
            setItems(resp.selected_items.map((item) => ({ ...item })));
          }
          if (opt.container_spec?.type) {
            setContainerType(opt.container_spec.type);
          }
          setActiveTab(opt.status === "validation_failed" ? "metrics" : "trace");
        }

        // Handle revision intent from floating chat by calling /api/agent/revise
        if (resp.revision_intent && effectivePlanId) {
          let revised = null;
          try {
            revised = await revisePlan({
              plan_id: effectivePlanId,
              new_container_type: resp.revision_intent.new_container_type,
              rule_overrides: resp.revision_intent.rule_overrides,
            });
          } catch (revErr) {
            const msg = String(revErr?.message || "");
            if (items.length > 0 && msg.toLowerCase().includes("tidak ditemukan")) {
              // Recover cleanly if plans.json was reset externally
              revised = await optimizeCargo({
                container_type:
                  resp.revision_intent.new_container_type || containerType,
                items,
                rules: {
                  ...rules,
                  ...(resp.revision_intent.rule_overrides || {}),
                },
              });
            } else {
              setChatMessages((prev) => [
                ...prev,
                {
                  role: "assistant",
                  content: `Revisi gagal dijalankan: ${msg}`,
                },
              ]);
            }
          }
          if (revised) {
            setPlan(revised);
            if (revised.container_spec?.type) {
              setContainerType(revised.container_spec.type);
            }
            setRightDrawerOpen(true);
            setActiveTab("trace");
            const specType = revised.container_spec?.type || containerType;
            setChatMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: `Revisi selesai (${revised.plan_id}) pada kontainer ${specType} dengan ${revised.placements.length} unit terpasang dan ${revised.risk_report.length} temuan risiko.`,
              },
            ]);
          }
        }

        if (resp.ready_to_visualize) {
          setChatMode("floating");
          setChatOpen(true);
          setLeftDrawerOpen(false); // keep left side clean for floating chat
          setRightDrawerOpen(true);
        }
      } catch (err) {
        const errMsg = err.message || "Gagal menghubungi agen chat.";
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: errMsg },
        ]);
      } finally {
        setChatSending(false);
      }
    },
    [chatMessages, items, containerType, rules, plan?.plan_id]
  );

  const handleChatFileUpload = useCallback(
    (fileName, parsed) => {
      const uploadedItems = parsed.items;
      const nextContainer = parsed.containerType || containerType;
      setItems(uploadedItems);
      setActiveScenarioId("");
      setContainerType(nextContainer);
      setPlan(null);
      handleChatSend(
        `Saya telah mengunggah file ${fileName} berisi ${uploadedItems.length} jenis barang. Tolong optimasi sekarang.`,
        uploadedItems,
        nextContainer,
        null
      );
    },
    [containerType, handleChatSend]
  );

  const handleSkipToCanvas = useCallback(() => {
    if (items.length === 0 && scenarios.length > 0) {
      const initial = scenarios[0];
      setActiveScenarioId(initial.id);
      setContainerType(initial.container_type || "20GP");
      setItems(initial.items.map((item) => ({ ...item })));
      setRules(initial.rules ? { ...initial.rules } : {});
    }
    setChatMode("floating");
    setChatOpen(false);
    setLeftDrawerOpen(true);
    setRightDrawerOpen(true);
  }, [items.length, scenarios]);

  const handleToggleLeftDrawer = useCallback(() => {
    setLeftDrawerOpen((prev) => {
      const next = !prev;
      if (next && chatMode === "floating") setChatOpen(false);
      return next;
    });
  }, [chatMode]);

  const handleToggleChat = useCallback(() => {
    setChatOpen((prev) => {
      const next = !prev;
      if (next && chatMode === "floating") setLeftDrawerOpen(false);
      return next;
    });
  }, [chatMode]);

  const handleCameraView = useCallback((view) => {
    viewportRef.current?.setCameraView(view);
  }, []);

  const containerSpec = useMemo(
    () =>
      plan?.container_spec ||
      CONTAINER_SPECS[containerType] ||
      CONTAINER_SPECS["20GP"],
    [plan?.container_spec, containerType]
  );

  const placements = useMemo(() => plan?.placements || [], [plan?.placements]);

  const itemsById = useMemo(() => {
    const map = {};
    items.forEach((item) => {
      map[item.id] = item;
    });
    return map;
  }, [items]);

  const invalidItemIds = useMemo(() => {
    const ids = new Set();
    if (plan?.status === "validation_failed" && Array.isArray(plan.risk_report)) {
      plan.risk_report.forEach((entry) => {
        (entry.affected_items || []).forEach((id) => ids.add(id));
      });
    }
    return ids;
  }, [plan]);

  const isBusy = isOptimizing || actionLoading || chatSending;

  return (
    <div className="app-shell">
      <ContainerViewport3D
        ref={viewportRef}
        containerSpec={containerSpec}
        placements={placements}
        itemsById={itemsById}
        cog={plan?.metrics?.cog || null}
        theme={theme}
      />

      <TopBar
        containerType={containerType}
        onContainerTypeChange={handleContainerTypeChange}
        plan={plan}
        theme={theme}
        onToggleTheme={() =>
          setTheme((prev) => (prev === "dark" ? "light" : "dark"))
        }
        leftDrawerOpen={leftDrawerOpen}
        onToggleLeftDrawer={handleToggleLeftDrawer}
        rightDrawerOpen={rightDrawerOpen}
        onToggleRightDrawer={() => setRightDrawerOpen((prev) => !prev)}
        chatOpen={chatOpen && chatMode === "floating"}
        onToggleChat={handleToggleChat}
        disabled={isBusy}
      />

      {errorBanner && (
        <div className="floating-error" role="alert">
          <div className="floating-error-left">
            <AlertCircle size={14} strokeWidth={1.7} />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--round"
            onClick={() => setErrorBanner("")}
            aria-label="Dismiss error"
          >
            <X size={13} strokeWidth={1.6} />
          </button>
        </div>
      )}

      <InputPanel
        isOpen={leftDrawerOpen}
        scenarios={scenarios}
        scenariosLoading={scenariosLoading}
        scenariosError={scenariosError}
        onReloadScenarios={loadScenarios}
        activeScenarioId={activeScenarioId}
        onSelectScenario={handleSelectScenario}
        items={items}
        onItemsChange={handleItemsChange}
        onImportContainerType={handleContainerTypeChange}
        invalidItemIds={invalidItemIds}
        onOptimize={handleOptimize}
        isOptimizing={isBusy}
        showChatButton={chatMode === "floating" && !chatOpen}
        onOpenChat={handleToggleChat}
      />

      <InspectorPanel
        isOpen={rightDrawerOpen}
        plan={plan}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      {chatMode === "floating" && (
        <BottomDock
          plan={plan}
          containerType={containerType}
          isBusy={isBusy}
          onCameraView={handleCameraView}
          onRevise={handleRevise}
          onDecision={handleDecision}
        />
      )}

      <AgentChatOverlay
        mode={chatMode}
        isOpen={chatOpen}
        onToggleOpen={handleToggleChat}
        onSkipToCanvas={handleSkipToCanvas}
        messages={chatMessages}
        quickReplies={chatQuickReplies}
        isSending={chatSending}
        onSendMessage={handleChatSend}
        onFileUploaded={handleChatFileUpload}
        leftDrawerOpen={leftDrawerOpen}
      />
    </div>
  );
}
