"""Task business rules, in ONE place (the REST views and your agent tools share them).

Rules never trust the caller: `user` comes from the authenticated request (or from
the identity Django stamped on the agent run), never from a model-chosen argument.
Ownership is enforced HERE, not in the UI.

Who can do what (decision of the starter, change it here and nowhere else):
- EVERYONE manages their own projects and tasks (create, edit, delete, attach files).
- A project that is not yours does not exist for you ("not found", never "forbidden"),
  EXCEPT for library admins, who can READ every project and task (to help a student),
  but still cannot change them: `visible_*` is for reading, `managed_*` for writing.
- A document id received from a client goes through
  `documents.provisional.attachable_document`; you can only attach YOUR OWN uploads.
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import date

from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.documents import lifecycle, provisional
from apps.tasks.models import Project, Task, TaskAttachment
from apps.users.roles import is_library_admin


class TaskError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code, self.message = code, message


UNSET = object()  # "argument not given": different from None (= clear it)

def visible_projects(user) -> QuerySet[Project]:
    """Projects `user` may READ: their own, or all of them for a library admin."""
    return Project.objects.all() if is_library_admin(user) else Project.objects.filter(owner=user)


def managed_projects(user) -> QuerySet[Project]:
    """Projects `user` may CHANGE: their own, always."""
    return Project.objects.filter(owner=user)


def visible_tasks(user) -> QuerySet[Task]:
    tasks = Task.objects.select_related("project").prefetch_related("documents")
    return tasks if is_library_admin(user) else tasks.filter(project__owner=user)


def managed_tasks(user) -> QuerySet[Task]:
    return Task.objects.select_related("project").filter(project__owner=user)


def search_tasks(user, *, project=None, status: str = "", query: str = "") -> QuerySet[Task]:
    tasks = visible_tasks(user)
    if project:
        tasks = tasks.filter(project_id=project)
    if status:
        tasks = tasks.filter(status=status)
    if query.strip():
        tasks = tasks.filter(Q(title__icontains=query.strip()) | Q(description__icontains=query.strip()))
    return tasks


@transaction.atomic
def create_task(
    user, *, project_id, title: str, description: str = "", due_date: date | None = None, document_ids: Iterable = ()
) -> Task:
    project = managed_projects(user).filter(pk=project_id).first()
    if project is None:
        raise TaskError("project_not_found", "This project does not exist.")
    if not title.strip():
        raise TaskError("title_required", "A task needs a title.")
    task = Task.objects.create(project=project, title=title.strip(), description=description, due_date=due_date)
    attach_documents(user, task, document_ids)
    return task


def set_status(user, task_id, status: str) -> Task:
    task = managed_tasks(user).filter(pk=task_id).first()
    if task is None:
        raise TaskError("task_not_found", "This task does not exist.")
    if status not in Task.Status.values:
        raise TaskError("invalid_status", f"Status must be one of {', '.join(Task.Status.values)}.")
    task.status = status
    task.completed_at = timezone.now() if status == Task.Status.DONE else None
    task.save(update_fields=["status", "completed_at", "updated_at"])
    return task


@transaction.atomic
def update_task(
    user,
    task_id,
    *,
    title: str | None = None,
    description: str | None = None,
    status: str | None = None,
    due_date=UNSET,
    project_id=UNSET,
) -> Task:
    """Change one of the user's tasks (owner only).

    Omitted fields are left unchanged. `due_date=None` clears the due date.
    `project_id` moves the task to another of the user's projects.
    """
    task = managed_tasks(user).filter(pk=task_id).first()
    if task is None:
        raise TaskError("task_not_found", "This task does not exist.")
    if title is not None:
        if not title.strip():
            raise TaskError("title_required", "A task needs a title.")
        task.title = title.strip()
    if description is not None:
        task.description = description
    if status is not None:
        if status not in Task.Status.values:
            raise TaskError("invalid_status", f"Status must be one of {', '.join(Task.Status.values)}.")
        task.status = status
        task.completed_at = timezone.now() if status == Task.Status.DONE else None
    if due_date is not UNSET:
        task.due_date = due_date
    if project_id is not UNSET:
        project = managed_projects(user).filter(pk=project_id).first()
        if project is None:
            raise TaskError("project_not_found", "This project does not exist.")
        task.project = project
    task.save()
    return task


@transaction.atomic
def delete_task(user, task_id) -> None:
    """Delete one of the user's tasks (owner only). Its attachment links go with it."""
    task = managed_tasks(user).filter(pk=task_id).first()
    if task is None:
        raise TaskError("task_not_found", "This task does not exist.")
    task.delete()

# --- Attachments -----------------------------------------------------------------


@transaction.atomic
def attach_documents(user, task: Task, document_ids: Iterable) -> list[TaskAttachment]:
    """Attach the user's provisional uploads to `task` (additive; ids already attached are skipped).

    Every id goes through `attachable_document`, then is confirmed in THIS transaction:
    if one id is refused, nothing is attached and nothing is confirmed.
    """
    if not managed_tasks(user).filter(pk=task.pk).exists():
        raise TaskError("task_not_found", "This task does not exist.")
    attachments = []
    for document_id in dict.fromkeys(str(i) for i in document_ids):  # unique, order kept
        document = provisional.attachable_document(user, document_id)
        if document is None:
            raise TaskError("document_not_found", "This document does not exist.")
        provisional.confirm(document)
        attachment, _ = TaskAttachment.objects.get_or_create(task=task, document=document)
        attachments.append(attachment)
    return attachments


@transaction.atomic
def detach_document(user, task_id, document_id) -> None:
    """Remove a document from a task; the document itself is deleted if nothing else uses it."""
    task = managed_tasks(user).filter(pk=task_id).first()
    if task is None:
        raise TaskError("task_not_found", "This task does not exist.")
    attachment = TaskAttachment.objects.filter(task=task, document_id=document_id).select_related("document").first()
    if attachment is None:
        raise TaskError("attachment_not_found", "This document is not attached to the task.")
    document = attachment.document
    attachment.delete()
    lifecycle.delete_if_unattached(document)
