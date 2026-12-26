"use client";

import { ListTodo, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/data-table";
import { AttachmentList } from "@/components/attachment-list";
import { FormDialog } from "@/components/form-dialog";
import { TaskForm } from "@/components/tasks/task-form";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api-fetch";
import { loadMe } from "@/lib/use-role";
import type { DocumentSummary } from "@/lib/document-upload";
import { cn } from "@/lib/utils";

type Status = "TODO" | "DOING" | "DONE";
type Project = { id: string; name: string; description: string; owner: string; task_count: number; open_count: number };
type Task = { id: string; project: string; project_name: string; title: string; description: string; status: Status; due_date: string | null; attachments: DocumentSummary[] };
type Page<T> = { count: number; results: T[] };

const STATUS_LABEL: Record<Status, string> = { TODO: "To do", DOING: "In progress", DONE: "Done" };
const asRows = <T,>(items: T[]) => items as unknown as DataTableRow[];

/**
 * Tasks: private projects and their tasks. Ownership is enforced by Django, never by this page.
 *
 * An admin also SEES other people's projects (read-only on the server): the page only offers
 * the edit controls on the user's own projects, so nobody clicks a button Django will refuse.
 */
export default function TasksPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"task" | "project" | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [toDetach, setToDetach] = useState<{ task: Task; document: DocumentSummary } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [me, setMe] = useState<string | null>(null);

  useEffect(() => {
    void loadMe().then((user) => setMe(user?.username ?? null));
  }, []);

  const ownProjects = projects.filter((project) => project.owner === me);
  const ownProjectIds = new Set(ownProjects.map((project) => project.id));
  const canEdit = (task: Task) => ownProjectIds.has(task.project);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page_size: "100" });
    if (projectId) params.set("project", projectId);
    if (status) params.set("status", status);
    if (query) params.set("q", query);
    const [projectsResult, tasksResult] = await Promise.all([
      apiJson<Page<Project>>("/api/tasks/projects?page_size=100", { fallback: "Could not load projects." }),
      apiJson<Page<Task>>(`/api/tasks/items?${params}`, { fallback: "Could not load tasks." }),
    ]).catch(() => [null, null] as const);
    if (projectsResult?.ok) setProjects(projectsResult.data.results);
    if (tasksResult?.ok) setTasks(tasksResult.data.results);
    const failed = [projectsResult, tasksResult].find((r) => r && !r.ok && !r.silent);
    setError(failed && !failed.ok ? failed.message : null);
    setLoading(false);
  }, [projectId, status, query]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function changeStatus(task: Task, next: Status) {
    const result = await apiJson(`/api/tasks/items/${task.id}`, { method: "PATCH", json: { status: next }, fallback: "Could not update the task." });
    if (!result.ok && !result.silent) toast.error(result.message);
    await load();
  }

  async function createProject(values: Record<string, string>): Promise<string | null> {
    const result = await apiJson("/api/tasks/projects", {
      method: "POST",
      json: { name: values.name, description: values.description ?? "" },
      fallback: "Could not create the project.",
    });
    if (!result.ok) return result.message;
    toast.success("Project created");
    await load();
    return null;
  }

  async function confirmDetach() {
    if (!toDetach) return;
    setDeleting(true);
    const result = await apiJson(`/api/tasks/items/${toDetach.task.id}/attachments/${toDetach.document.id}`, { method: "DELETE", fallback: "Could not detach the file." });
    setDeleting(false);
    if (result.ok) toast.success("File detached");
    else if (!result.silent) toast.error(result.message);
    setToDetach(null);
    await load();
  }

  async function confirmDelete() {
    const target = taskToDelete ? { url: `/api/tasks/items/${taskToDelete.id}`, label: "Task" } : projectToDelete ? { url: `/api/tasks/projects/${projectToDelete.id}`, label: "Project" } : null;
    if (!target) return;
    setDeleting(true);
    const result = await apiJson(target.url, { method: "DELETE", fallback: "Could not delete." });
    setDeleting(false);
    if (result.ok) {
      toast.success(`${target.label} deleted`);
      if (projectToDelete && projectToDelete.id === projectId) setProjectId("");
      setTaskToDelete(null);
      setProjectToDelete(null);
      await load();
    } else if (!result.silent) {
      toast.error(result.message);
    }
  }

  const columns: DataTableColumn[] = [
    {
      key: "title",
      label: "Task",
      render: (row) => {
        const task = row as unknown as Task;
        return (
          <div>
            <span className={cn("font-medium", task.status === "DONE" && "text-muted-foreground line-through")}>{task.title}</span>
            {task.description && <p className="line-clamp-1 text-xs text-muted-foreground">{task.description}</p>}
            <div className="mt-1">
              <AttachmentList
                compact
                documents={task.attachments ?? []}
                onDetach={canEdit(task) ? (document) => setToDetach({ task, document }) : undefined}
              />
            </div>
          </div>
        );
      },
    },
    { key: "project_name", label: "Project" },
    {
      key: "status",
      label: "Status",
      render: (row) => {
        const task = row as unknown as Task;
        if (!canEdit(task)) return <span className="text-sm">{STATUS_LABEL[task.status]}</span>;
        return (
          <SelectField aria-label={`Status of ${task.title}`} value={task.status} onChange={(event) => void changeStatus(task, event.target.value as Status)}>
            {(Object.keys(STATUS_LABEL) as Status[]).map((value) => (
              <option key={value} value={value}>
                {STATUS_LABEL[value]}
              </option>
            ))}
          </SelectField>
        );
      },
    },
    { key: "due_date", label: "Due" },
    {
      key: "actions",
      label: "",
      render: (row) => {
        const task = row as unknown as Task;
        if (!canEdit(task)) return null;
        return (
          <div className="flex justify-end">
            <Button variant="ghost" size="icon" aria-label={`Delete ${task.title}`} onClick={() => setTaskToDelete(task)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      },
    },
  ];

  const selectedProject = projects.find((project) => project.id === projectId);

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-6 overflow-auto px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <ListTodo className="size-3.5" /> Reading workspace
          </p>
          <h1 className="font-serif text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-slate-50">Tasks</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Your projects. Other readers never see them (nor would an agent acting for them); library admins can read them, without changing them.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="h-10 rounded-xl bg-white dark:bg-slate-900" onClick={() => setDialog("project")}>
            <Plus className="size-4" /> Project
          </Button>
          <Button className="h-10 rounded-xl shadow-sm shadow-indigo-600/20" onClick={() => setDialog("task")} disabled={ownProjects.length === 0}>
            <Plus className="size-4" /> Task
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <SelectField aria-label="Filter by project" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">All projects</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} ({project.open_count} open)
            </option>
          ))}
        </SelectField>
        <SelectField aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Any status</option>
          {(Object.keys(STATUS_LABEL) as Status[]).map((value) => (
            <option key={value} value={value}>
              {STATUS_LABEL[value]}
            </option>
          ))}
        </SelectField>
        <Input
          type="search"
          className="h-9 max-w-xs rounded-xl border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-950/40"
          placeholder="Search tasks…"
          aria-label="Search tasks"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {selectedProject && ownProjectIds.has(selectedProject.id) && (
          <Button variant="ghost" size="sm" onClick={() => setProjectToDelete(selectedProject)}>
            <Trash2 className="size-4" /> Delete “{selectedProject.name}”
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={asRows(tasks)}
        getRowId={(row) => (row as unknown as Task).id}
        loading={loading}
        error={error ? <p className="text-center text-sm text-destructive">{error}</p> : undefined}
        emptyMessage={projects.length === 0 && !loading ? "No project yet. Create one, or run `manage.py seed_demo_tasks`." : "No task matches."}
      />

      <FormDialog
        open={dialog === "project"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="New project"
        fields={[
          { name: "name", label: "Name", required: true },
          { name: "description", label: "Description", type: "textarea" },
        ]}
        submitLabel="Create project"
        onSubmit={createProject}
      />
      {dialog === "task" && <TaskForm projects={ownProjects} onClose={() => setDialog(null)} onSaved={() => void load()} />}

      <ConfirmDialog
        open={toDetach !== null}
        onOpenChange={(open) => !open && setToDetach(null)}
        title="Detach this file?"
        description={`“${toDetach?.document.filename ?? ""}” will be removed from this task.`}
        confirmLabel="Detach"
        onConfirm={() => void confirmDetach()}
        pending={deleting}
      />
      <ConfirmDialog
        open={taskToDelete !== null || projectToDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTaskToDelete(null);
            setProjectToDelete(null);
          }
        }}
        title={projectToDelete ? "Delete this project?" : "Delete this task?"}
        description={
          projectToDelete
            ? `“${projectToDelete.name}” and its ${projectToDelete.task_count} task(s) will be removed. This cannot be undone.`
            : `“${taskToDelete?.title ?? ""}” will be removed. This cannot be undone.`
        }
        onConfirm={() => void confirmDelete()}
        pending={deleting}
      />
    </div>
  );
}
