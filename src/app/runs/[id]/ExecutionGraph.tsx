"use client";

import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import {
  Download,
  Pause,
  Play,
  Search,
  StepBack,
  StepForward,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

export type ExecutionGraph = {
  run_id: string;
  source_text?: string;
  nodes: {
    id: string;
    kind: string;
    label: string;
    rule?: string;
    exact_value?: string;
    source_span?: number[];
    status: string;
  }[];
  edges: { source: string; target: string; kind: string; label?: string }[];
  scope: string;
};

type TraceNodeData = Record<string, unknown> & {
  label: string;
  kind: string;
  rule: string;
  exact_value: string;
  status: string;
};
type TraceFlowNode = Node<TraceNodeData, "trace">;
const NODE_WIDTH = 204;
const NODE_HEIGHT = 112;
const COLUMN_GAP = 100;
const ROW_GAP = 34;

function FlowNode({ data }: NodeProps<TraceFlowNode>) {
  return (
    <div className={`trace-flow-node ${data.kind} ${data.status}`}>
      {data.kind !== "source" && (
        <Handle
          type="target"
          position={Position.Left}
          aria-label="Incoming dependency"
        />
      )}
      <span className="trace-flow-kind">{data.kind.replaceAll("_", " ")}</span>
      <b title={data.label}>{data.label}</b>
      {data.rule && <small>{data.rule}</small>}
      {data.exact_value && <code>{data.exact_value}</code>}
      {data.kind !== "final_result" && data.kind !== "failure" && (
        <Handle
          type="source"
          position={Position.Right}
          aria-label="Outgoing dependency"
        />
      )}
    </div>
  );
}

const nodeTypes: NodeTypes = { trace: FlowNode };

function buildLayout(graph: ExecutionGraph): TraceFlowNode[] {
  const depth = new Map<string, number>();
  const incoming = new Map<string, number>();
  const predecessors = new Map<string, string[]>();
  for (const node of graph.nodes) incoming.set(node.id, 0);
  for (const edge of graph.edges) {
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
    predecessors.set(edge.target, [
      ...(predecessors.get(edge.target) ?? []),
      edge.source,
    ]);
  }
  const pending = graph.nodes
    .filter((node) => incoming.get(node.id) === 0)
    .map((node) => node.id);
  while (pending.length) {
    const id = pending.shift()!;
    const level = Math.max(
      0,
      ...(predecessors.get(id) ?? []).map(
        (source) => (depth.get(source) ?? 0) + 1,
      ),
    );
    depth.set(id, level);
    for (const edge of graph.edges.filter((item) => item.source === id)) {
      const next = incoming.get(edge.target)! - 1;
      incoming.set(edge.target, next);
      if (next === 0) pending.push(edge.target);
    }
  }
  const groups = new Map<number, string[]>();
  for (const node of graph.nodes) {
    const level = depth.get(node.id) ?? 0;
    groups.set(level, [...(groups.get(level) ?? []), node.id]);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [level, ids] of groups)
    ids.forEach((id, index) =>
      positions.set(id, {
        x: 42 + level * (NODE_WIDTH + COLUMN_GAP),
        y: 40 + index * (NODE_HEIGHT + ROW_GAP),
      }),
    );
  return graph.nodes.map((node) => ({
    id: node.id,
    type: "trace",
    position: positions.get(node.id) ?? { x: 0, y: 0 },
    data: {
      label: node.label,
      kind: node.kind,
      rule: node.rule ?? "",
      exact_value: node.exact_value ?? "",
      status: node.status,
    },
    draggable: true,
  }));
}

function reachable(
  start: string,
  edges: ExecutionGraph["edges"],
  reverse: boolean,
) {
  const visited = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of edges) {
      const from = reverse ? edge.target : edge.source;
      const to = reverse ? edge.source : edge.target;
      if (from === current && !visited.has(to)) {
        visited.add(to);
        queue.push(to);
      }
    }
  }
  return visited;
}

function xml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export default function ExecutionGraphView({
  graph,
}: {
  graph: ExecutionGraph;
}) {
  const layout = useMemo(() => buildLayout(graph), [graph]);
  const [nodes, setNodes, onNodesChange] = useNodesState<TraceFlowNode>(layout);
  const initialEdges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge, index) => ({
        id: `edge-${index}-${edge.source}-${edge.target}`,
        source: edge.source,
        target: edge.target,
        label: edge.label ?? edge.kind.replaceAll("_", " "),
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed },
        style: { stroke: "#6d7d91", strokeWidth: 1.5 },
        labelStyle: { fill: "#aab6c5", fontSize: 9 },
        labelBgStyle: { fill: "#10161f", fillOpacity: 0.94 },
      })),
    [graph.edges],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [query, setQuery] = useState("");
  const [selectedID, setSelectedID] = useState("");
  const [playbackIndex, setPlaybackIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const operations = useMemo(
    () => graph.nodes.filter((node) => node.kind === "operation"),
    [graph.nodes],
  );
  const selected = graph.nodes.find((node) => node.id === selectedID);

  useEffect(() => setNodes(layout), [layout, setNodes]);
  useEffect(() => setEdges(initialEdges), [initialEdges, setEdges]);
  useEffect(() => {
    if (!playing || !operations.length) return;
    const timer = window.setInterval(
      () =>
        setPlaybackIndex((index) => {
          if (index + 1 >= operations.length) {
            setPlaying(false);
            return operations.length - 1;
          }
          return index + 1;
        }),
      850,
    );
    return () => window.clearInterval(timer);
  }, [playing, operations.length]);

  const upstream = useMemo(
    () =>
      selectedID ? reachable(selectedID, graph.edges, true) : new Set<string>(),
    [selectedID, graph.edges],
  );
  const downstream = useMemo(
    () =>
      selectedID
        ? reachable(selectedID, graph.edges, false)
        : new Set<string>(),
    [selectedID, graph.edges],
  );
  const matching = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? new Set(
          graph.nodes
            .filter((node) =>
              `${node.label} ${node.rule ?? ""} ${node.exact_value ?? ""}`
                .toLocaleLowerCase()
                .includes(needle),
            )
            .map((node) => node.id),
        )
      : null;
  }, [graph.nodes, query]);

  const viewNodes = useMemo(
    () =>
      nodes.map((node, index) => {
        const isSelected = node.id === selectedID;
        const isMatch = !matching || matching.has(node.id);
        const isUpstream = selectedID && upstream.has(node.id) && !isSelected;
        const isDownstream =
          selectedID && downstream.has(node.id) && !isSelected;
        const operationIndex = operations.findIndex(
          (item) => item.id === node.id,
        );
        const beforePlayback =
          playbackIndex >= 0 &&
          operationIndex >= 0 &&
          operationIndex > playbackIndex;
        return {
          ...node,
          className: [
            isSelected && "trace-selected",
            isMatch ? "" : "trace-search-dim",
            isUpstream && "trace-upstream",
            isDownstream && "trace-downstream",
            beforePlayback && "trace-playback-pending",
          ]
            .filter(Boolean)
            .join(" "),
          style: {
            opacity: isMatch ? (beforePlayback ? 0.28 : 1) : 0.16,
            zIndex: isSelected ? 10 : index,
          },
        };
      }),
    [
      nodes,
      selectedID,
      matching,
      upstream,
      downstream,
      operations,
      playbackIndex,
    ],
  );

  const viewEdges = useMemo(
    () =>
      edges.map((edge) => {
        const selectedPath =
          selectedID &&
          upstream.has(edge.source) &&
          downstream.has(edge.target);
        const currentPlaybackEdge =
          playbackIndex >= 0 &&
          operations[playbackIndex] &&
          edge.target === operations[playbackIndex].id;
        const match =
          !matching || matching.has(edge.source) || matching.has(edge.target);
        return {
          ...edge,
          animated: Boolean(playing && currentPlaybackEdge),
          style: {
            ...edge.style,
            stroke: selectedPath
              ? "#a3a4ff"
              : currentPlaybackEdge
                ? "#34d399"
                : "#6d7d91",
            strokeWidth: selectedPath ? 2.6 : 1.5,
            opacity: match ? 1 : 0.12,
          },
        };
      }),
    [
      edges,
      selectedID,
      upstream,
      downstream,
      playbackIndex,
      operations,
      playing,
      matching,
    ],
  );

  const exportSvg = useCallback(() => {
    const byID = new Map(layout.map((node) => [node.id, node]));
    const maxX =
      Math.max(...layout.map((node) => node.position.x), 0) + NODE_WIDTH + 42;
    const maxY =
      Math.max(...layout.map((node) => node.position.y), 0) + NODE_HEIGHT + 42;
    const lines = graph.edges
      .map((edge) => {
        const source = byID.get(edge.source)?.position;
        const target = byID.get(edge.target)?.position;
        if (!source || !target) return "";
        const x1 = source.x + NODE_WIDTH;
        const y1 = source.y + NODE_HEIGHT / 2;
        const x2 = target.x;
        const y2 = target.y + NODE_HEIGHT / 2;
        return `<path d="M${x1} ${y1} C${x1 + 45} ${y1}, ${x2 - 45} ${y2}, ${x2} ${y2}" fill="none" stroke="#8392a5" stroke-width="2" marker-end="url(#arrow)"/><text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" fill="#abb7c5" font-size="11">${xml(edge.label ?? edge.kind.replaceAll("_", " "))}</text>`;
      })
      .join("");
    const cards = graph.nodes
      .map((node) => {
        const position = byID.get(node.id)?.position ?? { x: 0, y: 0 };
        const color =
          node.kind === "final_result"
            ? "#267a5b"
            : node.kind === "failure"
              ? "#9a4552"
              : node.kind === "operation"
                ? "#52577d"
                : "#344154";
        return `<g transform="translate(${position.x},${position.y})"><rect width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="10" fill="#141d28" stroke="${color}" stroke-width="2"/><text x="14" y="22" fill="#9ba8b8" font-size="10" letter-spacing="1">${xml(node.kind.replaceAll("_", " ").toUpperCase())}</text><text x="14" y="50" fill="#e8edf5" font-size="13">${xml(node.label.slice(0, 30))}</text><text x="14" y="76" fill="#9ba8b8" font-size="11">${xml(node.rule ?? "")}</text><text x="14" y="98" fill="#dce5ee" font-size="12" font-family="monospace">${xml(node.exact_value ?? "")}</text></g>`;
      })
      .join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}"><defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#8392a5"/></marker></defs><rect width="100%" height="100%" fill="#090c12"/>${lines}${cards}</svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `run-${graph.run_id}-graph.svg`;
    link.click();
    URL.revokeObjectURL(url);
  }, [graph, layout]);

  const selectedInputs = selected
    ? graph.edges.filter((edge) => edge.target === selected.id)
    : [];
  const selectNode = useCallback((id: string) => setSelectedID(id), []);

  return (
    <section className="run-graph">
      <header className="run-graph-header">
        <div>
          <h2>Execution graph</h2>
          <p>{graph.scope}</p>
        </div>
        <div className="run-graph-export">
          <button className="runs-refresh" onClick={exportSvg}>
            <Download size={13} /> Export SVG
          </button>
          <button
            className="runs-refresh"
            onClick={() =>
              void navigator.clipboard.writeText(JSON.stringify(graph, null, 2))
            }
          >
            <Download size={13} /> Copy graph JSON
          </button>
        </div>
      </header>
      <div className="run-graph-toolbar">
        <label className="run-graph-search">
          <Search size={14} />
          <span className="sr-only">Search graph</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search nodes, rules, or exact values"
          />
        </label>
        <div className="run-graph-playback">
          <button
            className="runs-refresh"
            aria-label="Previous operation"
            disabled={!operations.length || playbackIndex <= 0}
            onClick={() => {
              setPlaying(false);
              setPlaybackIndex(Math.max(0, playbackIndex - 1));
            }}
          >
            <StepBack size={14} />
          </button>
          <button
            className="runs-refresh"
            aria-label={
              playing ? "Pause trace playback" : "Play trace playback"
            }
            disabled={!operations.length}
            onClick={() => {
              if (playbackIndex >= operations.length - 1) setPlaybackIndex(-1);
              setPlaying((value) => !value);
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            className="runs-refresh"
            aria-label="Next operation"
            disabled={
              !operations.length || playbackIndex >= operations.length - 1
            }
            onClick={() => {
              setPlaying(false);
              setPlaybackIndex(
                Math.min(operations.length - 1, playbackIndex + 1),
              );
            }}
          >
            <StepForward size={14} />
          </button>
          <span>
            {operations.length
              ? playbackIndex < 0
                ? "All steps"
                : `${playbackIndex + 1} / ${operations.length}`
              : "No operation steps"}
          </span>
        </div>
      </div>
      <div
        className="run-graph-flow"
        role="region"
        aria-label="Interactive execution dependency graph"
      >
        <ReactFlow
          nodes={viewNodes}
          edges={viewEdges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_, node) => selectNode(node.id)}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.2}
          maxZoom={1.8}
          nodesConnectable={false}
          nodesFocusable
          edgesFocusable
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#27313d" gap={20} />
          <Controls showInteractive={false} />
          <MiniMap
            nodeColor={(node) =>
              node.data.kind === "final_result"
                ? "#34d399"
                : node.data.kind === "failure"
                  ? "#fb7185"
                  : node.data.kind === "operation"
                    ? "#8b8cf8"
                    : "#60a5fa"
            }
          />
        </ReactFlow>
      </div>
      {selected && (
        <section className="run-graph-inspector" aria-live="polite">
          <div>
            <span className="trace-flow-kind">
              {selected.kind.replaceAll("_", " ")}
            </span>
            <h3>{selected.label}</h3>
            <code>{selected.exact_value ?? "No exact value"}</code>
          </div>
          <div>
            <b>Rule</b>
            <span>{selected.rule ?? "Recorded source or result node"}</span>
            <b>Inputs</b>
            {selectedInputs.length ? (
              selectedInputs.map((edge) => (
                <span key={`${edge.source}-${edge.target}`}>
                  {graph.nodes.find((node) => node.id === edge.source)?.label ??
                    edge.source}{" "}
                  · {edge.label ?? edge.kind}
                </span>
              ))
            ) : (
              <span>No incoming dependencies</span>
            )}
            {selected.source_span && (
              <>
                <b>Source reference</b>
                <span>
                  {graph.source_text?.slice(
                    selected.source_span[0],
                    selected.source_span[1],
                  ) ??
                    `${selected.source_span[0]}–${selected.source_span[1]} bytes`}
                </span>
              </>
            )}
          </div>
          <small>
            Upstream nodes: {Math.max(upstream.size - 1, 0)} · Downstream nodes:{" "}
            {Math.max(downstream.size - 1, 0)}
          </small>
        </section>
      )}
      <details className="run-graph-text">
        <summary>Accessible text graph</summary>
        <ol>
          {graph.nodes.map((node) => (
            <li key={node.id}>
              <button onClick={() => selectNode(node.id)}>
                {node.kind.replaceAll("_", " ")}: {node.label}
                {node.exact_value ? ` = ${node.exact_value}` : ""}
              </button>
              {graph.edges
                .filter((edge) => edge.target === node.id)
                .map((edge) => (
                  <small key={`${edge.source}-${edge.target}`}>
                    ←{" "}
                    {graph.nodes.find((source) => source.id === edge.source)
                      ?.label ?? edge.source}{" "}
                    ({edge.label ?? edge.kind})
                  </small>
                ))}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
