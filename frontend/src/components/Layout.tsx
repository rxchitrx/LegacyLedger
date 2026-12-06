import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Bell,
  BookOpen,
  FileCheck,
  FileText,
  FolderLock,
  Landmark,
  LogOut,
  ScanSearch,
  Shield,
  ClipboardList,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { VetoBanner } from "./VetoBanner";

const OWNER_NAV = [
  { to: "/owner/estate", label: "Estate & Assets", icon: Landmark },
  { to: "/owner/documents", label: "Documents Vault", icon: FolderLock },
  { to: "/owner/extractions", label: "Extraction Review", icon: ScanSearch },
  { to: "/owner/alerts", label: "Release & Veto", icon: Bell },
  { to: "/owner/release-summary", label: "Release Summary", icon: FileCheck },
  { to: "/owner/privacy", label: "Privacy & Audit", icon: Shield },
];

const CLAIMANT_NAV = [
  { to: "/claimant/assets", label: "Assigned Claims", icon: ClipboardList },
  { to: "/claimant/release-requests", label: "Release Requests", icon: FileText },
  { to: "/claimant/guidance", label: "Guidance Q&A", icon: BookOpen },
  { to: "/claimant/release-summary", label: "Release Summary", icon: FileCheck },
  { to: "/claimant/privacy", label: "Privacy & Audit", icon: Shield },
];

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;

  const navItems = user.role === "OWNER" ? OWNER_NAV : CLAIMANT_NAV;

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#09090B]">
      {user.role === "OWNER" && <VetoBanner />}

      <div className="flex flex-1">
        <aside className="w-64 shrink-0 border-r border-[#E4E4E7] bg-[#F8F8F9] flex flex-col justify-between">
          <div>
            <div className="px-6 py-5 border-b border-[#E4E4E7]">
              <div className="font-mono text-xs uppercase tracking-[0.2em] text-[#71717A]">
                {user.role} PORTAL
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight text-[#09090B]">
                LegacyLedger
              </div>
            </div>

            <nav className="p-3 space-y-1">
              {navItems.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-[#09090B] text-white font-medium"
                        : "text-[#52525B] hover:bg-[#E4E4E7]/60 hover:text-[#09090B]"
                    }`
                  }
                >
                  <Icon className="h-4 w-4 stroke-[1.5]" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="p-4 border-t border-[#E4E4E7]">
            <div className="mb-3">
              <div className="text-sm font-medium text-[#09090B]">{user.display_name}</div>
              <div className="font-mono text-[11px] text-[#71717A]">@{user.username}</div>
            </div>
            <button onClick={handleLogout} className="btn-secondary w-full">
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </aside>

        <main className="flex-1 min-w-0 bg-white">
          <div className="max-w-6xl mx-auto px-8 py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}