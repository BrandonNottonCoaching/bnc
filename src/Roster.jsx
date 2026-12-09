import React, { useEffect, useState } from "react";
import { Users, ChevronRight, ChevronDown, Pencil, FolderPlus, Trash2, Check, X, AlertTriangle } from "lucide-react";
import { C, initials } from "./helpers";
import { Card, EmptyState, Sheet, PrimaryButton, GhostButton, TextField } from "./ui";
import { listClientGroups, setClientGroup, deleteClientAccount } from "./api";

export default function Roster({ clients, unreadIds = [], onSelect, onDeleted, showToast }) {
  const [groups, setGroups] = useState({}); // clientId -> group name
  const [manage, setManage] = useState(false);
  const [collapsed, setCollapsed] = useState({}); // group name -> true if collapsed
  const [groupSheetFor, setGroupSheetFor] = useState(null); // client being assigned
  const [deleteFor, setDeleteFor] = useState(null); // client being deleted

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const g = await listClientGroups();
        if (!cancelled) setGroups(g);
      } catch (e) { console.error(e); }
    })();
    return () => { cancelled = true; };
  }, [clients.length]);

  const groupNames = [...new Set(Object.values(groups).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const ungrouped = clients.filter((c) => !groups[c.id]);

  async function assignGroup(clientId, name) {
    setGroups((prev) => {
      const next = { ...prev };
      if (name) next[clientId] = name; else delete next[clientId];
      return next;
    });
    setGroupSheetFor(null);
    try {
      await setClientGroup(clientId, name || null);
      showToast && showToast(name ? "Moved to " + name : "Removed from folder");
    } catch (e) {
      console.error(e);
      showToast && showToast("Couldn't update folder");
    }
  }

  async function doDelete(client) {
    try {
      await deleteClientAccount(client.id);
      setGroups((prev) => { const n = { ...prev }; delete n[client.id]; return n; });
      setDeleteFor(null);
      onDeleted && onDeleted(client.id);
      showToast && showToast("Account deleted");
    } catch (e) {
      console.error(e);
      showToast && showToast("Couldn't delete account");
    }
  }

  function toggle(name) {
    setCollapsed((prev) => ({ ...prev, [name]: !prev[name] }));
  }

  return (
    <div style={{ padding: "18px 18px 90px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <h2 style={{ fontFamily: "Playfair Display, serif", fontSize: 23, color: C.ink, marginBottom: 2 }}>Your clients</h2>
          <p style={{ fontSize: 13.5, color: C.graphite, marginBottom: 18 }}>
            {manage ? "Move clients into folders or remove accounts." : "Select a client to view progress or train together live."}
          </p>
        </div>
        <button
          onClick={() => setManage((m) => !m)}
          style={{ flexShrink: 0, background: manage ? C.pine : C.stone, color: manage ? "#fff" : C.pine, border: "none", borderRadius: 999, padding: "8px 14px", fontSize: 12.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}
        >
          {manage ? <><Check size={14} /> Done</> : <><Pencil size={14} /> Manage</>}
        </button>
      </div>

      {clients.length === 0 && (
        <EmptyState icon={Users} title="No clients yet" sub="Clients appear here once they create an account as a client." />
      )}

      {groupNames.map((name) => {
        const list = clients.filter((c) => groups[c.id] === name);
        const isCollapsed = collapsed[name];
        return (
          <div key={name} style={{ marginBottom: 14 }}>
            <button onClick={() => toggle(name)} style={{ width: "100%", background: "none", border: "none", display: "flex", alignItems: "center", gap: 6, padding: "4px 0", marginBottom: 8 }}>
              <ChevronDown size={15} color={C.graphite} style={{ transform: isCollapsed ? "rotate(-90deg)" : "none", transition: "transform .2s" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: C.graphite, textTransform: "uppercase", letterSpacing: "0.06em" }}>{name}</span>
              <span style={{ fontSize: 11.5, color: C.graphite }}>· {list.length}</span>
            </button>
            {!isCollapsed && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {list.map((c) => (
                  <ClientRow key={c.id} c={c} unread={unreadIds.includes(c.id)} manage={manage} group={groups[c.id]} onSelect={onSelect} onGroup={() => setGroupSheetFor(c)} onDelete={() => setDeleteFor(c)} />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {ungrouped.length > 0 && (
        <div>
          {groupNames.length > 0 && (
            <div style={{ fontSize: 12, fontWeight: 700, color: C.graphite, textTransform: "uppercase", letterSpacing: "0.06em", padding: "4px 0", marginBottom: 8 }}>No folder</div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {ungrouped.map((c) => (
              <ClientRow key={c.id} c={c} unread={unreadIds.includes(c.id)} manage={manage} group={null} onSelect={onSelect} onGroup={() => setGroupSheetFor(c)} onDelete={() => setDeleteFor(c)} />
            ))}
          </div>
        </div>
      )}

      {groupSheetFor && (
        <GroupSheet client={groupSheetFor} current={groups[groupSheetFor.id] || null} existing={groupNames} onClose={() => setGroupSheetFor(null)} onAssign={(name) => assignGroup(groupSheetFor.id, name)} />
      )}
      {deleteFor && (
        <DeleteSheet client={deleteFor} onClose={() => setDeleteFor(null)} onConfirm={() => doDelete(deleteFor)} />
      )}
    </div>
  );
}

function ClientRow({ c, unread, manage, group, onSelect, onGroup, onDelete }) {
  return (
    <Card onClick={() => (!manage ? onSelect(c.id) : null)} style={{ display: "flex", alignItems: "center", gap: 12, padding: 12, cursor: manage ? "default" : "pointer" }}>
      <div style={{ position: "relative" }}>
        <div style={{ width: 38, height: 38, borderRadius: 999, background: C.pineTint, color: C.pineDeep, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13.5 }}>
          {initials(c.name)}
        </div>
        {unread && <span style={{ position: "absolute", top: -2, right: -2, width: 12, height: 12, borderRadius: 999, background: C.pine, border: `2px solid ${C.paper}` }} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, color: C.ink, fontSize: 15 }}>{c.name}</div>
        {unread && !manage && <div style={{ fontSize: 12, color: C.pine, fontWeight: 600 }}>New check-in</div>}
      </div>

      {manage ? (
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button onClick={(e) => { e.stopPropagation(); onGroup(); }} style={{ background: C.stone, border: "none", borderRadius: 999, padding: "7px 10px", display: "flex", alignItems: "center", gap: 5 }}>
            <FolderPlus size={14} color={C.pine} />
            <span style={{ fontSize: 11.5, fontWeight: 700, color: C.pine, maxWidth: 80, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{group || "Folder"}</span>
          </button>
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }} style={{ background: "#F6E5E2", border: "none", borderRadius: 999, padding: 8, display: "flex" }}>
            <Trash2 size={15} color={C.danger} />
          </button>
        </div>
      ) : (
        <ChevronRight size={18} color={C.graphite} />
      )}
    </Card>
  );
}

function GroupSheet({ client, current, existing, onClose, onAssign }) {
  const [newName, setNewName] = useState("");
  return (
    <Sheet title={`Folder for ${client.name}`} onClose={onClose}>
      {existing.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
          {existing.map((g) => (
            <button key={g} onClick={() => onAssign(g)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: current === g ? C.pineTint : C.stone, border: current === g ? `1px solid ${C.pine}` : "none", borderRadius: 12, padding: "12px 14px", textAlign: "left" }}>
              <span style={{ fontWeight: 600, color: C.ink, fontSize: 14 }}>{g}</span>
              {current === g && <Check size={16} color={C.pine} />}
            </button>
          ))}
        </div>
      )}

      <label style={{ fontSize: 11.5, color: C.graphite, fontWeight: 600 }}>New folder</label>
      <div style={{ display: "flex", gap: 8, marginTop: 4, marginBottom: 14 }}>
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="e.g. Online clients"
          style={{ flex: 1, padding: "10px 12px", borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 14, boxSizing: "border-box" }}
        />
        <button onClick={() => newName.trim() && onAssign(newName.trim())} disabled={!newName.trim()} style={{ background: C.pine, color: "#fff", border: "none", borderRadius: 10, padding: "0 16px", fontWeight: 700, fontSize: 13, opacity: newName.trim() ? 1 : 0.4 }}>
          Add
        </button>
      </div>

      {current && (
        <GhostButton onClick={() => onAssign(null)} icon={X}>Remove from {current}</GhostButton>
      )}
    </Sheet>
  );
}

function DeleteSheet({ client, onClose, onConfirm }) {
  const [step, setStep] = useState(1);
  return (
    <Sheet title={step === 1 ? "Delete account?" : "Are you absolutely sure?"} onClose={onClose}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
        <div style={{ width: 52, height: 52, borderRadius: 999, background: "#F6E5E2", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <AlertTriangle size={24} color={C.danger} />
        </div>
      </div>

      {step === 1 ? (
        <>
          <p style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.6, textAlign: "center", marginBottom: 6 }}>
            This permanently deletes <strong>{client.name}</strong>'s account and everything in it: their login, training history, nutrition, steps, check-ins, photos and progress.
          </p>
          <p style={{ fontSize: 13, color: C.danger, fontWeight: 600, textAlign: "center", marginBottom: 18 }}>
            This cannot be undone.
          </p>
          <button onClick={() => setStep(2)} style={{ width: "100%", background: C.danger, color: "#fff", border: "none", borderRadius: 12, padding: "14px", fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
            Continue
          </button>
          <GhostButton onClick={onClose}>Cancel, keep account</GhostButton>
        </>
      ) : (
        <>
          <p style={{ fontSize: 14.5, color: C.ink, lineHeight: 1.6, textAlign: "center", marginBottom: 18 }}>
            Last check. Tap below to permanently delete <strong>{client.name}</strong>'s account. There's no way to get it back.
          </p>
          <button onClick={onConfirm} style={{ width: "100%", background: C.danger, color: "#fff", border: "none", borderRadius: 12, padding: "14px", fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
            Delete {client.name}'s account permanently
          </button>
          <GhostButton onClick={onClose}>Cancel</GhostButton>
        </>
      )}
    </Sheet>
  );
}
