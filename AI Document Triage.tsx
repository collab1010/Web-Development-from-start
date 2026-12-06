"use client";

import React, { useState, useMemo } from "react";
import {
  FileText,
  Upload,
  Search,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Layers,
  Database,
  ShieldCheck,
  Sparkles,
  Eye,
  RefreshCw,
  DollarSign,
  Clock,
  ChevronRight,
  Cloud,
  Lock,
} from "lucide-react";

/**
 * ============================================================================
 * AI Document Triage & Knowledge Retrieval Workspace (AWS + MongoDB Hybrid RAG)
 * ============================================================================
* 1. Upload pipeline using AWS S3 presigned URLs combined with SHA-256 deduplication 
* 2. Layout-aware parsing and coordinate normalization powered by AWS Textract 
* 3. Two-step document triage featuring strict schema extraction alongside quote verification 
* 4. MongoDB Atlas hybrid search utilizing $rankFusion, enhanced by cross-encoder reranking 
* 5. Grounded streaming Q&A supported by an interactive PDF bounding-box citation inspector
 * ============================================================================
 */


// 1. TypeScript Domain Models (Mirroring MongoDB Atlas Collections)

type DocType = "INVOICE" | "MSA_CONTRACT" | "TECHNICAL_SPEC";
type ProcessingStatus = "QUEUED" | "PARSING" | "EXTRACTING" | "INDEXED" | "NEEDS_REVIEW";

interface NormalizedBox {
  page: number;
  x: number; // Normalized [0..1] horizontal offset
  y: number; // Normalized [0..1] vertical offset
  w: number; // Normalized [0..1] width
  h: number; // Normalized [0..1] height
}

interface ExtractedField {
  key: string;
  label: string;
  value: string | number;
  sourceQuote: string; // Verbatim substring verified against parsed text
  verified: boolean; // Deterministic substring verification flag
  confidence: number;
}

interface WorkspaceDocument {
  id: string;
  workspaceId: string;
  fileName: string;
  s3Key: string;
  fileHash: string;
  docType: DocType;
  status: ProcessingStatus;
  pageCount: number;
  extractedFields: ExtractedField[];
  updatedAt: string;
}

interface DocumentChunk {
  id: string;
  docId: string;
  docName: string;
  sectionHeader: string;
  pageNumber: number;
  markdownText: string;
  plainText: string;
  boundingBoxes: NormalizedBox[];
  vectorScore: number; // Simulated cosine similarity from Atlas Vector Search
  bm25Score: number; // Simulated lexical score from Atlas Search (Lucene)
}

interface CitationToken {
  chunkId: string;
  label: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  citations?: CitationToken[];
  telemetry?: {
    retrievalMs: number;
    rerankMs: number;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
  };
}


// 2. AWS Integration Config & Server Action Contracts (Reference Blueprints)


const AWS_PIPELINE_CONFIG = {
  region: "us-east-1",
  s3Bucket: "acme-doc-triage-private-prod",
  textractFeatures: ["TABLES", "FORMS", "LAYOUT"] as const,
  bedrockExtractionModel: "anthropic.claude-3-5-sonnet-20241022-v2:0",
  bedrockEmbeddingModel: "amazon.titan-embed-text-v2:0",
  mongoCollectionDocs: "documents",
  mongoCollectionChunks: "chunks",
};

/**
 * Deterministic Quote Verification Guardrail:
 * Ensures every LLM-extracted field quote actually exists in the raw parsed text
 * to eliminate silent field hallucinations.
 */
function verifyExtractedQuote(rawDocumentText: string, sourceQuote: string): boolean {
  const normalize = (str: string) => str.toLowerCase().replace(/\s+/g, " ").trim();
  return normalize(rawDocumentText).includes(normalize(sourceQuote));
}

/**
 * Reciprocal Rank Fusion (RRF) + Cross-Encoder Rerank Simulation:
 * Mirrors MongoDB Atlas $rankFusion combining dense vector + BM25 keyword ranks.
 */
function hybridSearchAndRerank(
  query: string,
  chunks: DocumentChunk[],
  selectedDocId: string | "ALL"
): Array<DocumentChunk & { rrfScore: number; rerankScore: number }> {
  const terms = query
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 2);

  const scoped =
    selectedDocId === "ALL" ? chunks : chunks.filter((c) => c.docId === selectedDocId);

  // Rank by vector score
  const byVector = [...scoped].sort((a, b) => b.vectorScore - a.vectorScore);
  // Compute lexical overlap boost + base BM25
  const withLexical = scoped.map((chunk) => {
    const textLower = chunk.plainText.toLowerCase();
    const hits = terms.reduce((acc, term) => (textLower.includes(term) ? acc + 1 : acc), 0);
    return { ...chunk, dynamicBm25: chunk.bm25Score + hits * 0.18 };
  });
  const byKeyword = [...withLexical].sort((a, b) => b.dynamicBm25 - a.dynamicBm25);

  const k = 60; // Standard RRF constant
  return withLexical
    .map((chunk) => {
      const vRank = byVector.findIndex((c) => c.id === chunk.id) + 1;
      const kRank = byKeyword.findIndex((c) => c.id === chunk.id) + 1;
      const rrfScore = 1 / (k + vRank) + 1 / (k + kRank);
      // Cross-encoder rerank score boosts exact multi-term interactions
      const rerankScore = Math.min(0.99, Number((rrfScore * 28 + chunk.dynamicBm25 * 0.25).toFixed(3)));
      return { ...chunk, rrfScore, rerankScore };
    })
    .sort((a, b) => b.rerankScore - a.rerankScore);
}


// 3. Seed Workspace Data (Pre-Indexed AWS Textract + Bedrock Output)


const INITIAL_DOCUMENTS: WorkspaceDocument[] = [
  {
    id: "doc_msa_2026",
    workspaceId: "ws_enterprise_01",
    fileName: "CloudScale_Enterprise_MSA_2026.pdf",
    s3Key: "uploads/ws_enterprise_01/2026/CloudScale_Enterprise_MSA_2026.pdf",
    fileHash: "sha256:9f84c2a1e7b04d...",
    docType: "MSA_CONTRACT",
    status: "INDEXED",
    pageCount: 12,
    updatedAt: "2 mins ago",
    extractedFields: [
      {
        key: "counterparty",
        label: "Counterparty Entity",
        value: "CloudScale Infrastructure Inc.",
        sourceQuote: "entered into by and between Acme Corp and CloudScale Infrastructure Inc.",
        verified: true,
        confidence: 0.99,
      },
      {
        key: "liabilityCap",
        label: "Liability Cap",
        value: "$2,500,000 USD (24 Months Fees)",
        sourceQuote: "aggregate liability shall not exceed $2,500,000 USD or 24 months of fees paid",
        verified: true,
        confidence: 0.97,
      },
      {
        key: "slaUptime",
        label: "Guaranteed SLA Uptime",
        value: "99.99% Monthly Uptime",
        sourceQuote: "Provider guarantees a Monthly Uptime Percentage of at least 99.99%",
        verified: true,
        confidence: 0.98,
      },
      {
        key: "terminationNotice",
        label: "Termination Notice",
        value: "60 Days Written Notice",
        sourceQuote: "either party may terminate for convenience upon sixty (60) days prior written notice",
        verified: true,
        confidence: 0.96,
      },
    ],
  },
  {
    id: "doc_inv_8841",
    workspaceId: "ws_enterprise_01",
    fileName: "AWS_DirectConnect_Invoice_8841.pdf",
    s3Key: "uploads/ws_enterprise_01/2026/AWS_DirectConnect_Invoice_8841.pdf",
    fileHash: "sha256:3c71b09d44a21f...",
    docType: "INVOICE",
    status: "NEEDS_REVIEW",
    pageCount: 3,
    updatedAt: "14 mins ago",
    extractedFields: [
      {
        key: "invoiceId",
        label: "Invoice Number",
        value: "INV-2026-8841",
        sourceQuote: "Invoice Reference: INV-2026-8841",
        verified: true,
        confidence: 0.99,
      },
      {
        key: "totalDue",
        label: "Total Amount Due",
        value: "$48,920.00",
        sourceQuote: "Total Balance Due (USD): $48,920.00",
        verified: true,
        confidence: 0.98,
      },
      {
        key: "poNumber",
        label: "Purchase Order Ref",
        value: "PO-99104-UNVERIFIED",
        sourceQuote: "PO Reference: PO-99102",
        verified: false, // Flagged by deterministic substring guardrail
        confidence: 0.61,
      },
    ],
  },
];

const INITIAL_CHUNKS: DocumentChunk[] = [
  {
    id: "c_01",
    docId: "doc_msa_2026",
    docName: "CloudScale_Enterprise_MSA_2026.pdf",
    sectionHeader: "Section 8.1 > Limitation of Liability",
    pageNumber: 7,
    markdownText:
      "### 8.1 Limitation of Liability\nExcept for gross negligence or willful misconduct, either party's aggregate liability shall not exceed **$2,500,000 USD** or 24 months of fees paid preceding the claim.",
    plainText:
      "8.1 Limitation of Liability Except for gross negligence or willful misconduct, either party aggregate liability shall not exceed $2,500,000 USD or 24 months of fees paid preceding the claim.",
    boundingBoxes: [{ page: 7, x: 0.1, y: 0.22, w: 0.8, h: 0.14 }],
    vectorScore: 0.92,
    bm25Score: 0.85,
  },
  {
    id: "c_02",
    docId: "doc_msa_2026",
    docName: "CloudScale_Enterprise_MSA_2026.pdf",
    sectionHeader: "Exhibit B > Service Level Agreement (SLA)",
    pageNumber: 11,
    markdownText:
      "| Metric | Commitment | Service Credit |\n|---|---|---|\n| Monthly Uptime | **99.99%** | 15% Monthly Fee |\n| P1 Incident Response | < 15 Minutes | 10% Monthly Fee |",
    plainText:
      "Metric Commitment Service Credit Monthly Uptime 99.99% 15% Monthly Fee P1 Incident Response < 15 Minutes 10% Monthly Fee",
    boundingBoxes: [{ page: 11, x: 0.1, y: 0.44, w: 0.8, h: 0.18 }],
    vectorScore: 0.89,
    bm25Score: 0.81,
  },
  {
    id: "c_03",
    docId: "doc_inv_8841",
    docName: "AWS_DirectConnect_Invoice_8841.pdf",
    sectionHeader: "Summary > Billing & Remittance",
    pageNumber: 1,
    markdownText:
      "**Invoice Reference:** `INV-2026-8841` | **Total Balance Due (USD):** `$48,920.00`\nRemit via ACH within Net-30 terms. S3/Textract processing batch ID: `tx-batch-09`.",
    plainText:
      "Invoice Reference INV-2026-8841 Total Balance Due USD $48,920.00 Remit via ACH within Net-30 terms. S3 Textract processing batch ID tx-batch-09.",
    boundingBoxes: [{ page: 1, x: 0.12, y: 0.65, w: 0.76, h: 0.15 }],
    vectorScore: 0.86,
    bm25Score: 0.91,
  },
];


// 4. Main Interactive Workspace Component


export default function DocumentTriageWorkspace() {
  const [documents, setDocuments] = useState<WorkspaceDocument[]>(INITIAL_DOCUMENTS);
  const [chunks] = useState<DocumentChunk[]>(INITIAL_CHUNKS);
  const [activeDocId, setActiveDocId] = useState<string>("doc_msa_2026");
  const [activeChunkId, setActiveChunkId] = useState<string>("c_01");
  const [searchQuery, setSearchQuery] = useState<string>("liability cap and SLA uptime");
  const [searchScope, setSearchScope] = useState<string | "ALL">("ALL");
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadStage, setUploadStage] = useState<string>("");

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "m_init",
      role: "assistant",
      text: "Workspace indexed via AWS Textract + Bedrock. Under the CloudScale MSA, aggregate liability is capped at $2,500,000 USD (or 24 months of fees) [c_01], and monthly uptime is guaranteed at 99.99% with a 15% service credit remedy [c_02].",
      citations: [
        { chunkId: "c_01", label: "c_01 · p.7" },
        { chunkId: "c_02", label: "c_02 · p.11" },
      ],
      telemetry: {
        retrievalMs: 42,
        rerankMs: 68,
        promptTokens: 610,
        completionTokens: 54,
        estimatedCostUsd: 0.0021,
      },
    },
  ]);
  const [chatInput, setChatInput] = useState<string>("");

  // Active document & highlighted chunk for the right-hand PDF Inspector
  const activeDocument = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? documents[0],
    [documents, activeDocId]
  );

  const activeChunk = useMemo(
    () => chunks.find((c) => c.id === activeChunkId) ?? chunks[0],
    [chunks, activeChunkId]
  );

  // Live hybrid search + cross-encoder reranking results
  const rankedChunks = useMemo(
    () => hybridSearchAndRerank(searchQuery, chunks, searchScope),
    [searchQuery, chunks, searchScope]
  );

  // Jump PDF inspector to a cited chunk
  const handleInspectCitation = (chunkId: string) => {
    const target = chunks.find((c) => c.id === chunkId);
    if (!target) return;
    setActiveDocId(target.docId);
    setActiveChunkId(target.id);
  };

  // Simulate AWS S3 Presigned Upload -> Textract -> Bedrock Schema Extraction
  const handleSimulatedAwsUpload = () => {
    if (isUploading) return;
    setIsUploading(true);
    setUploadStage("1/4 Requesting AWS S3 Presigned PUT URL...");

    setTimeout(() => setUploadStage("2/4 Running AWS Textract (TABLES + LAYOUT)..."), 700);
    setTimeout(() => setUploadStage("3/4 Bedrock Structured Extraction + Quote Guardrail..."), 1400);
    setTimeout(() => {
      const sampleRawText =
        "Technical Architecture Spec v4.2. Vector Dimensions: 1024 (Amazon Titan v2). Max P99 Latency Target: 180ms.";
      const quote = "Max P99 Latency Target: 180ms.";
      const isVerified = verifyExtractedQuote(sampleRawText, quote);

      const newDoc: WorkspaceDocument = {
        id: `doc_spec_${Date.now()}`,
        workspaceId: "ws_enterprise_01",
        fileName: "RAG_Latency_Architecture_Spec_v4.pdf",
        s3Key: "uploads/ws_enterprise_01/2026/RAG_Latency_Architecture_Spec_v4.pdf",
        fileHash: "sha256:7a11f8e2c9041b...",
        docType: "TECHNICAL_SPEC",
        status: isVerified ? "INDEXED" : "NEEDS_REVIEW",
        pageCount: 6,
        updatedAt: "Just now",
        extractedFields: [
          {
            key: "embeddingModel",
            label: "Embedding Model",
            value: "Amazon Titan Text Embeddings v2 (1024d)",
            sourceQuote: "Vector Dimensions: 1024 (Amazon Titan v2).",
            verified: true,
            confidence: 0.99,
          },
          {
            key: "p99Target",
            label: "P99 Latency SLA",
            value: "180ms",
            sourceQuote: quote,
            verified: isVerified,
            confidence: 0.98,
          },
        ],
      };

      setDocuments((prev) => [newDoc, ...prev]);
      setActiveDocId(newDoc.id);
      setIsUploading(false);
      setUploadStage("");
    }, 2100);
  };

  // Grounded Q&A submission using top reranked chunks
  const handleAskQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: chatInput.trim(),
    };

    const topHits = hybridSearchAndRerank(chatInput, chunks, "ALL").slice(0, 2);
    const primary = topHits[0];
    const secondary = topHits[1];

    const assistantMsg: ChatMessage = {
      id: `a_${Date.now() + 1}`,
      role: "assistant",
      text: primary
        ? `Based on ${primary.docName} (${primary.sectionHeader}), ${primary.plainText.slice(0, 145)}... [${primary.id}]${
            secondary ? ` Additional supporting context appears in ${secondary.sectionHeader} [${secondary.id}].` : ""
          }`
        : "Not found in workspace documents.",
      citations: topHits.map((c) => ({ chunkId: c.id, label: `${c.id} · p.${c.pageNumber}` })),
      telemetry: {
        retrievalMs: 38,
        rerankMs: 61,
        promptTokens: 740,
        completionTokens: 68,
        estimatedCostUsd: 0.0026,
      },
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    if (primary) handleInspectCitation(primary.id);
    setChatInput("");
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Top Architecture & AWS Telemetry Bar */}
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-white">
              AI Document Triage & Knowledge Retrieval Workspace
            </h1>
            <p className="text-xs text-slate-400 flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <Cloud className="w-3.5 h-3.5" /> AWS S3 + Textract + Bedrock
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-sky-400">
                <Database className="w-3.5 h-3.5" /> MongoDB Atlas $rankFusion
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden md:flex items-center gap-2 text-xs bg-slate-800/80 border border-slate-700 px-3 py-1.5 rounded-md text-slate-300">
            <Lock className="w-3.5 h-3.5 text-amber-400" />
            <span>Bucket: {AWS_PIPELINE_CONFIG.s3Bucket}</span>
          </div>
          <button
            onClick={handleSimulatedAwsUpload}
            disabled={isUploading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-medium text-white transition"
          >
            {isUploading ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>{uploadStage}</span>
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                <span>Upload PDF (S3 Presigned)</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main 3-Column Triage, Hybrid Retrieval & Citation Inspector Grid */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        {/* Column 1: Document Queue & Structured Triage Extraction (4 cols) */}
        <section className="lg:col-span-4 p-4 flex flex-col gap-4 overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              1. Triage Queue & Schema Extraction
            </h2>
            <span className="text-xs text-slate-500">{documents.length} Docs</span>
          </div>

          {/* Document Cards */}
          <div className="space-y-2">
            {documents.map((doc) => {
              const selected = doc.id === activeDocument.id;
              return (
                <button
                  key={doc.id}
                  onClick={() => setActiveDocId(doc.id)}
                  className={`w-full text-left p-3 rounded-lg border transition ${
                    selected
                      ? "bg-indigo-950/40 border-indigo-500/60"
                      : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
                      <span className="text-sm font-medium text-slate-100 truncate">
                        {doc.fileName}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                        doc.status === "INDEXED"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {doc.status}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Type: {doc.docType}</span>
                    <span>
                      {doc.pageCount} pages • {doc.updatedAt}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Strict Schema Extracted Fields with Quote Verification Guardrail */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Validated JSON Fields ({activeDocument.docType})</span>
              </div>
              <span className="text-[11px] text-slate-400">Zod + Substring Check</span>
            </div>

            <div className="space-y-2.5">
              {activeDocument.extractedFields.map((field) => (
                <div
                  key={field.key}
                  className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800/90 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{field.label}</span>
                    {field.verified ? (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" /> Verified ({Math.round(field.confidence * 100)}%)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                        <AlertTriangle className="w-3 h-3" /> Quote Mismatch
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-white">{field.value}</div>
                  <div className="text-[11px] text-slate-500 italic truncate">
                    “{field.sourceQuote}”
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Column 2: Hybrid Search ($rankFusion) + Grounded Streaming Q&A (4 cols) */}
        <section className="lg:col-span-4 p-4 flex flex-col gap-4 overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              2. Hybrid Retrieval & Cited Q&A
            </h2>
            <span className="text-[11px] text-indigo-400">RRF + Reranker</span>
          </div>

          {/* Hybrid Search Controls */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search exact IDs, clauses, or concepts..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Scope:</span>
              <select
                value={searchScope}
                onChange={(e) => setSearchScope(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
              >
                <option value="ALL">All Workspace Documents</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fileName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Top Reranked Chunks */}
          <div className="space-y-2">
            {rankedChunks.map((chunk) => (
              <button
                key={chunk.id}
                onClick={() => handleInspectCitation(chunk.id)}
                className={`w-full text-left p-2.5 rounded-lg border transition ${
                  activeChunk.id === chunk.id
                    ? "bg-slate-800/90 border-indigo-500/60"
                    : "bg-slate-900/40 border-slate-800 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono text-indigo-400">
                    [{chunk.id}] p.{chunk.pageNumber}
                  </span>
                  <span className="text-emerald-400 font-medium">
                    Rerank: {chunk.rerankScore}
                  </span>
                </div>
                <div className="text-xs font-medium text-slate-200 mt-0.5 truncate">
                  {chunk.sectionHeader}
                </div>
                <p className="text-[11px] text-slate-400 line-clamp-2 mt-1">{chunk.plainText}</p>
              </button>
            ))}
          </div>

          {/* Grounded Q&A Stream Panel */}
          <div className="flex-1 flex flex-col rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden min-h-[260px]">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-400" /> Grounded Answers
              </span>
              <span className="text-[10px] text-slate-500">Click badges to inspect PDF</span>
            </div>

            <div className="flex-1 p-3 space-y-3 overflow-y-auto">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-2.5 rounded-lg text-xs space-y-2 ${
                    msg.role === "user"
                      ? "bg-indigo-600/20 border border-indigo-500/30 text-indigo-100 ml-6"
                      : "bg-slate-950 border border-slate-800 text-slate-200"
                  }`}
                >
                  <p className="leading-relaxed">{msg.text}</p>

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {msg.citations.map((cit) => (
                        <button
                          key={cit.chunkId}
                          onClick={() => handleInspectCitation(cit.chunkId)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 text-[11px] font-mono"
                        >
                          <Eye className="w-3 h-3" />
                          <span>{cit.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.telemetry && (
                    <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {msg.telemetry.retrievalMs + msg.telemetry.rerankMs}ms
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="w-3 h-3" />
                        {msg.telemetry.promptTokens + msg.telemetry.completionTokens} tok
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-400/80">
                        <DollarSign className="w-3 h-3" />
                        {msg.telemetry.estimatedCostUsd.toFixed(4)}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAskQuestion} className="p-2 border-t border-slate-800 flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask a question grounded in your docs..."
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white inline-flex items-center gap-1"
              >
                <span>Ask</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </section>

        {/* Column 3: Visual Source & Normalized Bounding-Box Inspector (4 cols) */}
        <section className="lg:col-span-4 p-4 flex flex-col gap-4 bg-slate-950">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              3. Citation Bounding-Box Inspector
            </h2>
            <span className="text-xs font-mono text-indigo-400">
              Page {activeChunk.pageNumber} • [{activeChunk.id}]
            </span>
          </div>

          {/* Simulated PDF Page Canvas with Normalized [0..1] Bounding-Box Overlay */}
          <div className="relative flex-1 min-h-[420px] rounded-xl border border-slate-800 bg-white text-slate-900 p-6 shadow-inner overflow-hidden flex flex-col justify-between">
            {/* Document Header Watermark */}
            <div className="border-b border-slate-200 pb-3 flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-semibold text-slate-700 truncate max-w-[70%]">
                {activeChunk.docName}
              </span>
              <span>Page {activeChunk.pageNumber}</span>
            </div>

            {/* Simulated Page Body Lines */}
            <div className="my-auto space-y-3 text-xs text-slate-400 select-none">
              <div className="h-2.5 bg-slate-200 rounded w-3/4" />
              <div className="h-2.5 bg-slate-200 rounded w-full" />
              <div className="h-2.5 bg-slate-200 rounded w-5/6" />
              <div className="p-3 rounded bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[11px] whitespace-pre-wrap">
                {activeChunk.markdownText}
              </div>
              <div className="h-2.5 bg-slate-200 rounded w-2/3" />
              <div className="h-2.5 bg-slate-200 rounded w-4/5" />
            </div>

            {/* Normalized Bounding-Box Overlays (Resolution-Independent) */}
            {activeChunk.boundingBoxes.map((box, idx) => (
              <div
                key={idx}
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.w * 100}%`,
                  height: `${box.h * 100}%`,
                }}
                className="absolute border-2 border-amber-500 bg-amber-400/20 rounded pointer-events-none transition-all duration-300"
              >
                <span className="absolute -top-5 left-0 bg-amber-500 text-slate-950 text-[10px] font-bold px-1.5 py-0.5 rounded">
                  Cited Region [{activeChunk.id}]
                </span>
              </div>
            ))}

            {/* Footer Coordinate Metadata */}
            <div className="border-t border-slate-200 pt-2 flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span>Section: {activeChunk.sectionHeader}</span>
              <span>
                BBox: [{activeChunk.boundingBoxes[0]?.x}, {activeChunk.boundingBoxes[0]?.y}]
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
