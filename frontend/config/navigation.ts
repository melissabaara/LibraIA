import { Bell, Files, Library, ListTodo, MessageSquare, type LucideIcon } from "lucide-react";

export type NavItem = { label: string; href: string; icon: LucideIcon };
export type NavGroup = { label: string; items: NavItem[] };

/**
 * The main navigation: ONE place. The sidebar and the global search both read it.
 * Add a page = add a line here (and a route under `app/(app)/`).
 */
export const NAV_GROUPS: NavGroup[] = [
  { label: "Discover", items: [{ label: "Chat", href: "/chat", icon: MessageSquare }] },
  {
    label: "Your library",
    items: [
      { label: "Library", href: "/library", icon: Library },
      { label: "Tasks", href: "/tasks", icon: ListTodo },
      { label: "Reminders", href: "/reminders", icon: Bell },
    ],
  },
  { label: "Tools", items: [{ label: "Documents", href: "/documents", icon: Files }] },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);
