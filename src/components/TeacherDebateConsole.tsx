import { useState, useEffect } from "react";
import { 
  collection, 
  query, 
  orderBy, 
  onSnapshot, 
  doc, 
  addDoc, 
  updateDoc, 
  deleteDoc,
  serverTimestamp 
} from "firebase/firestore";
import { db } from "../firebase";
import { Room, DebateArgument, Participant } from "../types";
import { 
  Sparkles, 
  Users, 
  Flame, 
  ThumbsUp, 
  ShieldAlert, 
  Zap, 
  ArrowRight, 
  Clock, 
  Award, 
  Activity, 
  MessageSquareX,
  Trash2
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface TeacherDebateConsoleProps {
  room: Room;
  participants: Participant[];
  onEndActivity: () => void;
}

export default function TeacherDebateConsole({
  room,
  participants,
  onEndActivity
}: TeacherDebateConsoleProps) {
  const [argumentsList, setArgumentsList] = useState<DebateArgument[]>([]);
  const [sortBy, setSortBy] = useState<"latest" | "popular">("latest");
  const [isGeneratingCatalyst, setIsGeneratingCatalyst] = useState(false);
  const [catalystError, setCatalystError] = useState<string | null>(null);

  const debateConfig = room.liveDebate || {
    prompt: "To what extent does digital architecture shape human morality?",
    sideA: "Structure Dictates Norms",
    sideB: "Human Agency Primacy"
  };

  // 1. Live stream actual posted arguments
  useEffect(() => {
    const qArgs = query(
      collection(db, "rooms", room.roomId, "debate_arguments"),
      orderBy("timestamp", "desc")
    );

    const unsubscribe = onSnapshot(qArgs, (snap) => {
      const args: DebateArgument[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data();
        args.push({
          id: docSnap.id,
          author: data.author,
          authorTeam: data.authorTeam,
          avatar: data.avatar,
          content: data.content,
          timestamp: data.timestamp,
          likes: data.likes || 0,
          likedBy: data.likedBy || [],
          challenged: data.challenged || false,
          tags: data.tags || []
        });
      });
      setArgumentsList(args);
    });

    return unsubscribe;
  }, [room.roomId]);

  // 2. Count current stances
  const sideAVoters = participants.filter(p => p.answers && p.answers[0] === "A");
  const sideBVoters = participants.filter(p => p.answers && p.answers[0] === "B");
  const totalStanceVotes = sideAVoters.length + sideBVoters.length;

  const pctA = totalStanceVotes > 0 ? Math.round((sideAVoters.length / totalStanceVotes) * 100) : 50;
  const pctB = totalStanceVotes > 0 ? Math.round((sideBVoters.length / totalStanceVotes) * 100) : 50;

  // 3. AISocratic Catalyst trigger
  const handleTriggerAICatalyst = async () => {
    setIsGeneratingCatalyst(true);
    setCatalystError(null);

    try {
      const response = await fetch("/api/debate/catalyst", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: debateConfig.prompt,
          arguments: argumentsList.slice(0, 5).map(a => ({
            author: a.author,
            content: a.content
          }))
        })
      });

      if (!response.ok) {
        throw new Error("Failed to contact Socratic catalyst middleware.");
      }

      const data = await response.json();
      const catalystContent = data.catalyst;

      // Post Socratic catalyst directly into debate_arguments feed so everyone sees it live!
      await addDoc(collection(db, "rooms", room.roomId, "debate_arguments"), {
        author: "Socrates (AI Catalyst)",
        authorTeam: "Neutral",
        avatar: "https://images.unsplash.com/photo-1507679799987-c73779587ccf?auto=format&fit=crop&w=100&q=80",
        content: catalystContent,
        timestamp: new Date().toISOString(), // Use simple string for reliable sorting/timestamping in preview
        likes: 0,
        likedBy: [],
        challenged: false,
        tags: ["#Catalyst", "#Disruptor"]
      });

    } catch (e: any) {
      console.error(e);
      setCatalystError(e.message || "Something went wrong. Let's retry.");
    } finally {
      setIsGeneratingCatalyst(false);
    }
  };

  // 4. Toggle Socratic Challenge on arguments
  const handleToggleChallenge = async (argId: string, currentChallenged: boolean) => {
    try {
      const docRef = doc(db, "rooms", room.roomId, "debate_arguments", argId);
      await updateDoc(docRef, {
        challenged: !currentChallenged
      });
    } catch (e) {
      console.error("Failed to challenge claim", e);
    }
  };

  // 5. Delete extreme/clatter argument if needed
  const handleDeleteArgument = async (argId: string) => {
    if (!confirm("Are you sure you want to permanently delete this argument claim?")) {
      return;
    }
    try {
      const docRef = doc(db, "rooms", room.roomId, "debate_arguments", argId);
      await deleteDoc(docRef);
    } catch (e) {
      console.error("Failed to delete argument", e);
    }
  };

  // Sort logic
  const sortedArgs = [...argumentsList].sort((a, b) => {
    if (sortBy === "popular") {
      return b.likes - a.likes || (b.timestamp > a.timestamp ? 1 : -1);
    }
    return b.timestamp > a.timestamp ? 1 : -1;
  });

  const initials = (n: string) => (n || "?").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  const argCount = (name: string) => argumentsList.filter(a => a.author === name).length;

  return (
    <div id="teacher-debate-console-root" className="bg-white rounded-2xl overflow-hidden border border-slate-200 shadow-[0_20px_60px_rgba(15,23,42,0.08)]">
      {/* Console header */}
      <div className="flex flex-col sm:flex-row items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50 gap-3">
        <div className="flex items-center gap-4">
          <div className="flex gap-1.5">
            <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
            <div className="w-2.5 h-2.5 rounded-full bg-yellow-400" />
            <div className="w-2.5 h-2.5 rounded-full bg-green-400" />
          </div>
          <span className="text-slate-400 text-[10px] font-mono tracking-widest uppercase">SSLive Console · Live Debate</span>
        </div>
        <div className="flex bg-slate-200/70 p-1 rounded-xl gap-1">
          {(["latest", "popular"] as const).map(k => (
            <button key={k} onClick={() => setSortBy(k)}
              className={`px-3 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${sortBy === k ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}>
              {k === "latest" ? "Latest" : "Popular"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
          </span>
          <span className="text-emerald-600 font-mono text-[11px] font-bold">LIVE: {participants.length} STUDENTS</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[520px]">
        {/* Left: participants */}
        <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 flex flex-col justify-between gap-4 bg-slate-50/50">
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-slate-500 font-mono text-[10px] tracking-wider uppercase font-bold">Active participants</h3>
              <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />
            </div>
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
              {participants.length === 0 ? (
                <p className="text-xs text-slate-400 italic">Waiting for students to join…</p>
              ) : participants.map((p, idx) => {
                const stance = p.answers && p.answers[0];
                const n = argCount(p.name);
                return (
                  <div key={p.id || idx} className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-white">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 ${stance === "A" ? "bg-amber-500" : stance === "B" ? "bg-emerald-600" : "bg-indigo-500"}`}>{initials(p.name)}</div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 truncate">{p.name}</p>
                        <p className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                          <span className={`w-1.5 h-1.5 rounded-full ${stance ? "bg-emerald-500" : "bg-slate-300"}`} />
                          {stance === "A" ? "Thesis" : stance === "B" ? "Antithesis" : "Deciding"}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-slate-500 shrink-0" title="Arguments posted">💬 {n}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <button onClick={handleTriggerAICatalyst} disabled={isGeneratingCatalyst}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-2">
              <Sparkles size={14} className={isGeneratingCatalyst ? "animate-spin" : ""} />
              {isGeneratingCatalyst ? "Thinking of a challenge…" : "Inject AI catalyst"}
            </button>
            {catalystError && <p className="text-[10px] font-mono text-rose-600 bg-rose-50 border border-rose-100 p-2 rounded-lg text-center">{catalystError}</p>}
            <p className="text-[10px] text-slate-400 leading-snug text-center">Posts a tough question to the stream when the class agrees too fast.</p>
          </div>
        </div>

        {/* Main: prompt, meter, stream */}
        <div className="lg:col-span-9 p-6 sm:p-8 flex flex-col gap-6">
          <div className="text-center space-y-4">
            <span className="inline-block px-3 py-1 rounded-full bg-violet-100 text-violet-700 text-[10px] font-mono font-bold tracking-widest uppercase">Live debate</span>
            <h2 className="text-xl sm:text-2xl font-display font-medium text-slate-900 leading-snug max-w-2xl mx-auto">"{debateConfig.prompt}"</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/60">
              <div className="flex justify-between items-center mb-1">
                <span className="text-[11px] font-mono font-bold text-amber-700 uppercase">A. {debateConfig.sideA}</span>
                <span className="text-sm font-mono font-black text-amber-700">{pctA}%</span>
              </div>
              <p className="text-[10px] font-mono text-amber-700/70">{sideAVoters.length} students</p>
            </div>
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60">
              <div className="flex justify-between items-center mb-1">
                <span className="text-[11px] font-mono font-bold text-emerald-700 uppercase">B. {debateConfig.sideB}</span>
                <span className="text-sm font-mono font-black text-emerald-700">{pctB}%</span>
              </div>
              <p className="text-[10px] font-mono text-emerald-700/70">{sideBVoters.length} students</p>
            </div>
          </div>
          <div className="w-full h-3 bg-slate-100 rounded-full flex overflow-hidden -mt-2">
            <motion.div className="bg-amber-400 h-full" animate={{ width: `${pctA}%` }} transition={{ duration: 0.5 }} />
            <motion.div className="bg-emerald-500 h-full" animate={{ width: `${pctB}%` }} transition={{ duration: 0.5 }} />
          </div>

          <div className="flex items-center gap-2 border-t border-slate-100 pt-4">
            <Flame className="text-rose-500" size={15} />
            <h3 className="text-sm font-bold text-slate-800">Arguments</h3>
            <span className="text-[10px] font-mono text-slate-400">({argumentsList.length})</span>
          </div>

          <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
            <AnimatePresence initial={false}>
              {sortedArgs.length === 0 ? (
                <div className="py-10 text-center text-slate-400 space-y-2">
                  <Clock className="mx-auto text-slate-300 animate-pulse" size={26} />
                  <p className="text-xs italic">No arguments yet. Students pick a side and post from their phones.</p>
                </div>
              ) : sortedArgs.map((arg) => {
                const isCatalyst = arg.tags && arg.tags.includes("#Catalyst");
                return (
                  <motion.div key={arg.id} layoutId={`arg-card-${arg.id}`}
                    initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}
                    className={`p-4 rounded-xl border ${isCatalyst ? "bg-indigo-50 border-indigo-200" : arg.challenged ? "bg-rose-50 border-rose-200" : "bg-white border-slate-200"}`}>
                    <div className="flex gap-3">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 ${isCatalyst ? "bg-indigo-600" : arg.authorTeam === "A" ? "bg-amber-500" : arg.authorTeam === "B" ? "bg-emerald-600" : "bg-slate-400"}`}>
                        {isCatalyst ? <Sparkles size={14} /> : initials(arg.author)}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-800">{isCatalyst ? "AI catalyst" : arg.author}</span>
                          {!isCatalyst && arg.authorTeam && (
                            <span className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded ${arg.authorTeam === "A" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                              {arg.authorTeam === "A" ? debateConfig.sideA : debateConfig.sideB}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-slate-700 leading-relaxed break-words">{arg.content}</p>
                        <div className="pt-1 flex items-center gap-3 text-[10px] font-mono text-slate-400 font-semibold">
                          <span className="flex items-center gap-1"><ThumbsUp size={11} className="text-indigo-500" /> {arg.likes}</span>
                          <div className="ml-auto flex items-center gap-2">
                            {!isCatalyst && (
                              <button onClick={() => handleToggleChallenge(arg.id, arg.challenged)}
                                className={`px-2 py-1 rounded text-[10px] border cursor-pointer flex items-center gap-1 ${arg.challenged ? "bg-rose-600 border-rose-600 text-white" : "bg-slate-50 border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-300"}`}>
                                <ShieldAlert size={10} /> {arg.challenged ? "Challenged" : "Challenge"}
                              </button>
                            )}
                            <button onClick={() => handleDeleteArgument(arg.id)} title="Delete"
                              className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer">
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>

          <div className="mt-auto flex justify-between items-center border-t border-slate-100 pt-3 text-[10px] font-mono text-slate-400 uppercase">
            <span>Status: debate live</span>
            <button onClick={onEndActivity} className="text-rose-500 hover:text-rose-700 font-bold cursor-pointer">End debate</button>
          </div>
        </div>
      </div>
    </div>
  );
}
