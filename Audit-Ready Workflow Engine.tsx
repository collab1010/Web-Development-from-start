"use client";
import React, { useState } from "react";
type Role = "EMPLOYEE" | "MANAGER" | "DIRECTOR" | "ADMIN" | "AUDITOR";
type WorkflowStatus =
  | "DRAFT"
  | "PENDING_MANAGER"
  | "PENDING_DIRECTOR"
  | "APPROVED"
  | "REJECTED";
interface TicketPayload {
  description: string;
  estimatedBudget: number;
  departmentCode: string;
  costCenterCode?: string;
  rejectionReason?: string;
  reviewerNotes?: string;
}

interface Ticket {
  id: string;
  title: string;
  status: WorkflowStatus;
  payload: TicketPayload;
  version: number;
}

interface AuditHistoryItem {
  version: number;
  status: WorkflowStatus;
  changedBy: string;
  changedAt: string;
  diff: Record<string, any>;
  fullPayload: TicketPayload;
}

interface CommentNode {
  id: string;
  author: string;
  role: Role;
  body: string;
  timestamp: string;
  replies?: CommentNode[];
}

export default function EnhancedWorkflowEngine() {
  const [currentRole, setCurrentRole] = useState<Role>("EMPLOYEE");
  const [activeTab, setActiveTab] = useState<
    "workflow" | "audit" | "discussion"
  >("workflow");

  const [ticket, setTicket] = useState<Ticket>({
    id: "t-90210",
    title: "Enterprise Multi-Region AWS Migration & Security Hardening",
    status: "DRAFT",
    payload: {
      description:
        "Upgrade production database clusters and enforce zero-trust network policies.",
      estimatedBudget: 45000,
      departmentCode: "ENG-INFRA",
    },
    version: 1,
  });

  const [history, setHistory] = useState<AuditHistoryItem[]>([
    {
      version: 1,
      status: "DRAFT",
      changedBy: "Alice (EMPLOYEE)",
      changedAt: new Date().toLocaleString(),
      diff: { action: "TICKET_CREATED", initialPayload: ticket.payload },
      fullPayload: { ...ticket.payload },
    },
  ]);

  const [selectedHistoryIndex, setSelectedHistoryIndex] = useState<number>(0);

  const [comments, setComments] = useState<CommentNode[]>([
    {
      id: "c1",
      author: "Bob (MANAGER)",
      role: "MANAGER",
      body: "Please verify if third-party security auditing is included in this budget estimate.",
      timestamp: "2 hours ago",
      replies: [
        {
          id: "c2",
          author: "Alice (EMPLOYEE)",
          role: "EMPLOYEE",
          body: "Yes, audit fees from SecureCorp are factored into the $45k total.",
          timestamp: "1 hour ago",
        },
      ],
    },
  ]);

  const [newCommentBody, setNewCommentBody] = useState("");
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const handleTransition = (
    targetStatus: WorkflowStatus,
    payloadUpdates: Partial<TicketPayload>,
  ) => {
    const nextVersion = ticket.version + 1;
    const nextPayload = { ...ticket.payload, ...payloadUpdates };
    const diff: Record<string, any> = {};
    if (ticket.status !== targetStatus)
      diff.status = { from: ticket.status, to: targetStatus };
    Object.keys(payloadUpdates).forEach((key) => {
      const k = key as keyof TicketPayload;
      if (ticket.payload[k] !== nextPayload[k]) {
        diff[k] = { from: ticket.payload[k], to: nextPayload[k] };
      }
    });

    setTicket({
      ...ticket,
      status: targetStatus,
      payload: nextPayload,
      version: nextVersion,
    });

    const newAuditEntry: AuditHistoryItem = {
      version: nextVersion,
      status: targetStatus,
      changedBy: `${currentRole} User`,
      changedAt: new Date().toLocaleString(),
      diff,
      fullPayload: { ...nextPayload },
    };

    const updatedHistory = [...history, newAuditEntry];
    setHistory(updatedHistory);
    setSelectedHistoryIndex(updatedHistory.length - 1);
  };
  const handleRollback = (index: number) => {
    const targetSnapshot = history[index];
    setTicket({
      ...ticket,
      status: targetSnapshot.status,
      payload: { ...targetSnapshot.fullPayload },
      version: targetSnapshot.version,
    });
    setSelectedHistoryIndex(index);
  };
  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCommentBody.trim()) return;
    setComments([
      ...comments,
      {
        id: Date.now().toString(),
        author: `${currentRole} User`,
        role: currentRole,
        body: newCommentBody,
        timestamp: "Just now",
      },
    ]);
    setNewCommentBody("");
  };

  const handleAddReply = (parentId: string) => {
    if (!replyBody.trim()) return;
    setComments(
      comments.map((c) => {
        if (c.id === parentId) {
          return {
            ...c,
            replies: [
              ...(c.replies || []),
              {
                id: Date.now().toString(),
                author: `${currentRole} User`,
                role: currentRole,
                body: replyBody,
                timestamp: "Just now",
              },
            ],
          };
        }
        return c;
      }),
    );
    setReplyBody("");
    setReplyingToId(null);
  };

  const exportAuditReport = () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(
        JSON.stringify({ ticket, history, comments }, null, 2),
      );
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute(
      "download",
      `audit-report-${ticket.id}-v${ticket.version}.json`,
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };
  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 font-sans p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-center gap-4 shadow-lg">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span>
              Audit-Ready CMS & Workflow Engine
            </h1>
            <p className="text-xs text-slate-400">
              Simulate RBAC, Temporal Auditing, & Recursive State Machines
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="text-xs text-slate-400 font-medium">
              Active Role Context:
            </label>
            <select
              value={currentRole}
              onChange={(e) => setCurrentRole(e.target.value as Role)}
              className="bg-slate-900 border border-slate-600 text-emerald-400 font-mono text-xs rounded-lg px-3 py-2 focus:ring-2 focus:ring-emerald-500 outline-none"
            >
              <option value="EMPLOYEE">EMPLOYEE (Author)</option>
              <option value="MANAGER">MANAGER (L1 Approver)</option>
              <option value="DIRECTOR">DIRECTOR (L2 Approver)</option>
              <option value="ADMIN">ADMIN (System Override)</option>
              <option value="AUDITOR">AUDITOR (Read-Only Compliance)</option>
            </select>
          </div>
        </div>
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-6 shadow-md flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
              <span>ID: {ticket.id}</span>
              <span>•</span>
              <span>Dept: {ticket.payload.departmentCode}</span>
              <span>•</span>
              <span className="text-emerald-400 font-bold">
                v{ticket.version}
              </span>
            </div>
            <h2 className="text-lg font-semibold text-white">{ticket.title}</h2>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`px-3 py-1 rounded-full text-xs font-mono uppercase font-bold tracking-wide ${
                ticket.status === "APPROVED"
                  ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                  : ticket.status === "REJECTED"
                    ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                    : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
              }`}
            >
              {ticket.status}
            </span>
            <button
              onClick={exportAuditReport}
              className="bg-slate-700 hover:bg-slate-600 text-xs font-mono px-3 py-1.5 rounded-lg border border-slate-600 transition"
            >
              Export Audit JSON
            </button>
          </div>
        </div>
        <div className="flex border-b border-slate-700 text-sm">
          <button
            onClick={() => setActiveTab("workflow")}
            className={`py-3 px-6 font-medium border-b-2 transition ${activeTab === "workflow" ? "border-emerald-500 text-emerald-400" : "border-transparent text-slate-400 hover:text-slate-200"}`}
          >
            Workflow & Action Panel
          </button>
          <button
            onClick={() => setActiveTab("audit")}
            className={`py-3 px-6 font-medium border-b-2 transition ${activeTab === "audit" ? "border-emerald-500 text-emerald-400" : "border-transparent text-slate-400 hover:text-slate-200"}`}
          >
            Temporal Audit & Time-Travel
          </button>
          <button
            onClick={() => setActiveTab("discussion")}
            className={`py-3 px-6 font-medium border-b-2 transition ${activeTab === "discussion" ? "border-emerald-500 text-emerald-400" : "border-transparent text-slate-400 hover:text-slate-200"}`}
          >
            Threaded Discussion ({comments.length})
          </button>
        </div>
        {activeTab === "workflow" && (
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 space-y-6 shadow-md">
            <div className="flex justify-between items-center border-b border-slate-700 pb-4">
              <h3 className="text-md font-semibold text-slate-200">
                State Machine Mutation Guard
              </h3>
              <span className="text-xs font-mono text-slate-400">
                Current Actor Role:{" "}
                <strong className="text-emerald-400">{currentRole}</strong>
              </span>
            </div>
            {ticket.status === "DRAFT" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  handleTransition("PENDING_MANAGER", {
                    description: fd.get("description") as string,
                    estimatedBudget: Number(fd.get("estimatedBudget")),
                  });
                }}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-mono text-slate-400 mb-1">
                    PROJECT DESCRIPTION
                  </label>
                  <textarea
                    name="description"
                    defaultValue={ticket.payload.description}
                    rows={3}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-200 focus:ring-2 focus:ring-emerald-500 outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono text-slate-400 mb-1">
                    ESTIMATED BUDGET ($)
                  </label>
                  <input
                    type="number"
                    name="estimatedBudget"
                    defaultValue={ticket.payload.estimatedBudget}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-200 focus:ring-2 focus:ring-emerald-500 outline-none"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={!["EMPLOYEE", "ADMIN"].includes(currentRole)}
                  className={`w-full py-2.5 rounded-lg text-sm font-semibold transition ${["EMPLOYEE", "ADMIN"].includes(currentRole) ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow" : "bg-slate-700 text-slate-500 cursor-not-allowed"}`}
                >
                  {["EMPLOYEE", "ADMIN"].includes(currentRole)
                    ? "Submit Ticket for Manager Review"
                    : "Restricted: Requires EMPLOYEE or ADMIN role"}
                </button>
              </form>
            )}
            {ticket.status === "PENDING_MANAGER" && (
              <div className="space-y-4">
                <div className="p-4 bg-slate-900 rounded-lg border border-slate-700 space-y-2 text-sm">
                  <p className="text-slate-300">
                    <strong>Description:</strong> {ticket.payload.description}
                  </p>
                  <p className="text-slate-300">
                    <strong>Budget:</strong> $
                    {ticket.payload.estimatedBudget.toLocaleString()}
                  </p>
                </div>
                <div className="flex gap-4 pt-2">
                  <button
                    onClick={() =>
                      handleTransition("PENDING_DIRECTOR", {
                        reviewerNotes:
                          "Approved by Manager, escalated for Director sign-off.",
                      })
                    }
                    disabled={!["MANAGER", "ADMIN"].includes(currentRole)}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition ${["MANAGER", "ADMIN"].includes(currentRole) ? "bg-blue-600 hover:bg-blue-500 text-white" : "bg-slate-700 text-slate-500 cursor-not-allowed"}`}
                  >
                    Escalate to Director (L2)
                  </button>
                  <button
                    onClick={() =>
                      handleTransition("REJECTED", {
                        rejectionReason:
                          "Budget exceeds departmental Q3 threshold.",
                      })
                    }
                    disabled={!["MANAGER", "ADMIN"].includes(currentRole)}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition ${["MANAGER", "ADMIN"].includes(currentRole) ? "bg-rose-600 hover:bg-rose-500 text-white" : "bg-slate-700 text-slate-500 cursor-not-allowed"}`}
                  >
                    Reject Ticket
                  </button>
                </div>
              </div>
            )}
            {ticket.status === "PENDING_DIRECTOR" && (
              <div className="space-y-4">
                <div className="p-4 bg-slate-900 rounded-lg border border-slate-700 space-y-2 text-sm">
                  <p className="text-slate-300">
                    <strong>Manager Notes:</strong>{" "}
                    {ticket.payload.reviewerNotes}
                  </p>
                  <p className="text-slate-300">
                    <strong>Requested Budget:</strong> $
                    {ticket.payload.estimatedBudget.toLocaleString()}
                  </p>
                </div>
                <div className="flex gap-4 pt-2">
                  <button
                    onClick={() =>
                      handleTransition("APPROVED", {
                        costCenterCode: "CC-AWS-INFRA-889",
                      })
                    }
                    disabled={!["DIRECTOR", "ADMIN"].includes(currentRole)}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition ${["DIRECTOR", "ADMIN"].includes(currentRole) ? "bg-emerald-600 hover:bg-emerald-500 text-white" : "bg-slate-700 text-slate-500 cursor-not-allowed"}`}
                  >
                    Final Approve & Assign Cost Center
                  </button>
                  <button
                    onClick={() =>
                      handleTransition("REJECTED", {
                        rejectionReason: "Rejected at Director review stage.",
                      })
                    }
                    disabled={!["DIRECTOR", "ADMIN"].includes(currentRole)}
                    className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition ${["DIRECTOR", "ADMIN"].includes(currentRole) ? "bg-rose-600 hover:bg-rose-500 text-white" : "bg-slate-700 text-slate-500 cursor-not-allowed"}`}
                  >
                    Reject Ticket
                  </button>
                </div>
              </div>
            )}
            {ticket.status === "APPROVED" && (
              <div className="p-5 bg-emerald-950/40 border border-emerald-500/30 rounded-xl space-y-2 text-sm">
                <div className="font-bold text-emerald-400 text-base">
                  Workflow Successfully Completed & Audit-Locked
                </div>
                <p className="text-slate-300">
                  Cost Center Assigned:{" "}
                  <code className="bg-slate-900 px-2 py-1 rounded text-emerald-300 font-mono">
                    {ticket.payload.costCenterCode}
                  </code>
                </p>
                <p className="text-xs text-slate-400 font-mono">
                  All subsequent modifications are prohibited unless overridden
                  by ADMIN role.
                </p>
              </div>
            )}
            {ticket.status === "REJECTED" && (
              <div className="p-5 bg-rose-950/40 border border-rose-500/30 rounded-xl space-y-3 text-sm">
                <div className="font-bold text-rose-400 text-base">
                  Workflow Terminated
                </div>
                <p className="text-slate-300">
                  <strong>Reason:</strong> {ticket.payload.rejectionReason}
                </p>
                {["EMPLOYEE", "ADMIN"].includes(currentRole) && (
                  <button
                    onClick={() =>
                      handleTransition("DRAFT", { rejectionReason: undefined })
                    }
                    className="mt-2 bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-mono px-3 py-2 rounded-lg transition"
                  >
                    Reset Record to Draft for Revision
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {activeTab === "audit" && (
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 space-y-6 shadow-md">
            <div className="flex justify-between items-center border-b border-slate-700 pb-4">
              <div>
                <h3 className="text-md font-semibold text-slate-200">
                  PostgreSQL Temporal Version Ledger
                </h3>
                <p className="text-xs text-slate-400">
                  Scrub timeline to inspect exact historical state snapshots &
                  JSON diffs
                </p>
              </div>
              <span className="text-xs font-mono bg-slate-900 border border-slate-700 px-3 py-1 rounded-lg text-emerald-400 font-bold">
                Viewing Version {history[selectedHistoryIndex].version} of{" "}
                {history.length}
              </span>
            </div>
            <div className="space-y-2">
              <input
                type="range"
                min={0}
                max={history.length - 1}
                value={selectedHistoryIndex}
                onChange={(e) =>
                  setSelectedHistoryIndex(Number(e.target.value))
                }
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <div className="flex justify-between text-xs font-mono text-slate-400">
                <span>v1 ({history[0].changedAt})</span>
                <span>Latest Active (v{history.length})</span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono bg-slate-900 border border-slate-700 p-4 rounded-xl">
              <div>
                <span className="text-slate-400">Status:</span>{" "}
                <span className="text-emerald-400 font-bold">
                  {history[selectedHistoryIndex].status}
                </span>
              </div>
              <div>
                <span className="text-slate-400">Changed By:</span>{" "}
                <span className="text-slate-200">
                  {history[selectedHistoryIndex].changedBy}
                </span>
              </div>
              <div>
                <span className="text-slate-400">Timestamp:</span>{" "}
                <span className="text-slate-200">
                  {history[selectedHistoryIndex].changedAt}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="text-xs font-mono text-slate-400 uppercase tracking-wide">
                  Computed JSONB Diff
                </h4>
                <pre className="p-4 bg-slate-900 border border-slate-700 text-emerald-400 font-mono text-xs rounded-xl overflow-x-auto h-48">
                  {JSON.stringify(history[selectedHistoryIndex].diff, null, 2)}
                </pre>
              </div>
              <div className="space-y-2">
                <h4 className="text-xs font-mono text-slate-400 uppercase tracking-wide">
                  Complete Snapshot Payload
                </h4>
                <pre className="p-4 bg-slate-900 border border-slate-700 text-blue-300 font-mono text-xs rounded-xl overflow-x-auto h-48">
                  {JSON.stringify(
                    history[selectedHistoryIndex].fullPayload,
                    null,
                    2,
                  )}
                </pre>
              </div>
            </div>
            {["ADMIN", "AUDITOR"].includes(currentRole) && (
              <div className="pt-4 border-t border-slate-700 flex justify-end">
                <button
                  onClick={() => handleRollback(selectedHistoryIndex)}
                  className="bg-amber-600 hover:bg-amber-500 text-white text-xs font-mono px-4 py-2 rounded-lg transition shadow"
                >
                  Rollback Ticket State to Version{" "}
                  {history[selectedHistoryIndex].version}
                </button>
              </div>
            )}
          </div>
        )}
        {activeTab === "discussion" && (
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 space-y-6 shadow-md">
            <div className="border-b border-slate-700 pb-4">
              <h3 className="text-md font-semibold text-slate-200">
                Recursive Comment Threads
              </h3>
              <p className="text-xs text-slate-400">
                Contextual stakeholder collaboration tied directly to ticket ID{" "}
                {ticket.id}
              </p>
            </div>

            <div className="space-y-4">
              {comments.map((comment) => (
                <div
                  key={comment.id}
                  className="bg-slate-900 border border-slate-700 rounded-xl p-4 space-y-3"
                >
                  <div className="flex justify-between items-center text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-200">
                        {comment.author}
                      </span>
                      <span className="bg-slate-800 border border-slate-600 px-2 py-0.5 rounded text-emerald-400 font-mono">
                        {comment.role}
                      </span>
                    </div>
                    <span className="text-slate-400 font-mono">
                      {comment.timestamp}
                    </span>
                  </div>
                  <p className="text-sm text-slate-300">{comment.body}</p>

                  {/* Nested Replies */}
                  {comment.replies &&
                    comment.replies.map((reply) => (
                      <div
                        key={reply.id}
                        className="ml-6 mt-3 bg-slate-800/60 border-l-2 border-emerald-500 p-3 rounded-r-lg space-y-1"
                      >
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-bold text-slate-200">
                            {reply.author}
                          </span>
                          <span className="text-slate-400 font-mono">
                            {reply.timestamp}
                          </span>
                        </div>
                        <p className="text-xs text-slate-300">{reply.body}</p>
                      </div>
                    ))}
                  {replyingToId === comment.id ? (
                    <div className="mt-3 flex gap-2 pt-2 border-t border-slate-800">
                      <input
                        type="text"
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                        placeholder="Write a reply..."
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        onClick={() => handleAddReply(comment.id)}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs px-3 py-1.5 rounded-lg"
                      >
                        Reply
                      </button>
                      <button
                        onClick={() => setReplyingToId(null)}
                        className="bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs px-3 py-1.5 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setReplyingToId(comment.id)}
                      className="text-xs font-mono text-emerald-400 hover:underline pt-1"
                    >
                      + Reply to thread
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form
              onSubmit={handleAddComment}
              className="flex gap-2 pt-4 border-t border-slate-700"
            >
              <input
                type="text"
                value={newCommentBody}
                onChange={(e) => setNewCommentBody(e.target.value)}
                placeholder="Ask a question or leave stakeholder notes..."
                className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-sm text-slate-200 outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition shadow"
              >
                Post Comment
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
