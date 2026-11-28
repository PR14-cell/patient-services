"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { InteractionModal } from "@/components/interactions/InteractionModal";
import {
  Clock,
  Search,
  PhoneCall,
  RefreshCw,
} from "lucide-react";

interface FollowUpTask {
  id: string;
  patient_id: string;
  patient_name?: string;
  patient_phone?: string;
  patient_account_masked?: string;
  practice_id: string;
  assigned_user_name?: string;
  follow_up_type: string;
  priority: string;
  due_date: string;
  due_time?: string;
  notes?: string;
  last_interaction_date?: string;
  last_outcome?: string;
  current_attempt_number?: number;
}

interface FollowUpQueue {
  overdue: FollowUpTask[];
  due_today: FollowUpTask[];
  upcoming: FollowUpTask[];
  total_count: number;
}

export default function FollowUpsPage() {
  const [queue, setQueue] = useState<FollowUpQueue | null>(null);
  const [activeTab, setActiveTab] = useState<"due_today" | "overdue" | "upcoming">("due_today");
  const [searchTerm, setSearchTerm] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);

  // Modal interaction trigger
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState<string | undefined>(undefined);
  const [selectedFollowUpId, setSelectedFollowUpId] = useState<string | undefined>(undefined);

  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await apiClient.get<FollowUpQueue>("/follow-ups/queue");
      setQueue(data);
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQueue();

    const handleInteractionLogged = () => {
      loadQueue();
    };

    window.addEventListener("interaction_logged", handleInteractionLogged);
    return () => {
      window.removeEventListener("interaction_logged", handleInteractionLogged);
    };
  }, [loadQueue]);

  const handleWork = (task: FollowUpTask) => {
    setSelectedPatientId(task.patient_id);
    setSelectedFollowUpId(task.id);
    setModalOpen(true);
  };

  const currentList = (queue ? queue[activeTab] : []) || [];
  const filteredList = currentList.filter((item) => {
    const matchesSearch =
      (item.patient_name && item.patient_name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (item.patient_phone && item.patient_phone.includes(searchTerm)) ||
      (item.patient_account_masked && item.patient_account_masked.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesPriority = priorityFilter === "all" || item.priority === priorityFilter;

    return matchesSearch && matchesPriority;
  });

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-4 max-w-7xl mx-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-md border border-slate-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-700" />
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  Follow-up & callback queue
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Prioritized queue of patient callbacks, scheduled appointment verifications, and voicemail follow-ups.
              </p>
            </div>

            <button
              onClick={loadQueue}
              disabled={isLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh queue</span>
            </button>
          </div>

          {/* TAB BAR & FILTERS */}
          <div className="bg-white p-3 rounded-md border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Tabs */}
            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-md text-xs font-medium">
              <button
                onClick={() => setActiveTab("due_today")}
                className={`px-3 py-1.5 rounded-sm transition cursor-pointer ${
                  activeTab === "due_today"
                    ? "bg-white text-slate-900 shadow-xs font-semibold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Due today ({queue?.due_today?.length ?? 0})
              </button>
              <button
                onClick={() => setActiveTab("overdue")}
                className={`px-3 py-1.5 rounded-sm transition cursor-pointer ${
                  activeTab === "overdue"
                    ? "bg-red-600 text-white shadow-xs font-semibold"
                    : "text-red-600 hover:text-red-700 font-medium"
                }`}
              >
                Overdue ({queue?.overdue?.length ?? 0})
              </button>
              <button
                onClick={() => setActiveTab("upcoming")}
                className={`px-3 py-1.5 rounded-sm transition cursor-pointer ${
                  activeTab === "upcoming"
                    ? "bg-white text-slate-900 shadow-xs font-semibold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Upcoming ({queue?.upcoming?.length ?? 0})
              </button>
            </div>

            {/* Filter Inputs */}
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search name, phone, account..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 transition"
                />
              </div>

              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-900"
              >
                <option value="all">All priorities</option>
                <option value="High">High priority</option>
                <option value="Medium">Medium priority</option>
                <option value="Low">Low priority</option>
              </select>
            </div>
          </div>

          {/* QUEUE CARDS */}
          <div className="bg-white rounded-md border border-slate-200 shadow-sm overflow-hidden">
            <div className="divide-y divide-slate-100">
              {filteredList.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs font-medium">
                  No follow-up tasks match the current filter in this queue.
                </div>
              ) : (
                filteredList.map((task) => (
                  <div key={task.id} className="p-3.5 hover:bg-slate-50/70 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900">{task.patient_name}</span>
                        {task.patient_account_masked && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                            {task.patient_account_masked}
                          </span>
                        )}
                        <span className={`text-[10px] font-medium px-2 py-0.5 rounded-sm border ${
                          task.priority === "High"
                            ? "bg-red-50 text-red-700 border-red-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                        }`}>
                          {task.follow_up_type} ({task.priority})
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          Due: <span className="font-medium text-slate-800">{task.due_date}</span>
                          {task.due_time && ` at ${task.due_time}`}
                        </span>
                      </div>

                      <div className="text-xs text-slate-500">
                        Phone: <span className="font-medium text-slate-800 font-mono tabular-nums">{task.patient_phone}</span>
                        {task.assigned_user_name && ` • Owner: ${task.assigned_user_name}`}
                        {task.last_outcome && ` • Previous: ${task.last_outcome} (Attempt #${task.current_attempt_number ?? 1})`}
                      </div>

                      {task.notes && (
                        <p className="text-xs text-slate-600 italic bg-slate-50 p-2 rounded border border-slate-200">
                          &quot;{task.notes}&quot;
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <button
                        onClick={() => handleWork(task)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>Record callback</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <InteractionModal
          isOpen={modalOpen}
          onClose={() => {
            setModalOpen(false);
            setSelectedPatientId(undefined);
            setSelectedFollowUpId(undefined);
          }}
          preselectedPatientId={selectedPatientId}
          preselectedFollowUpId={selectedFollowUpId}
          onSuccess={loadQueue}
        />
      </AppShell>
    </ProtectedRoute>
  );
}
