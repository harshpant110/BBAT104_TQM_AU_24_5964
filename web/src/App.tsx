import { useMutation } from "@tanstack/react-query";
import { Component, type ReactNode, useEffect, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { call, type Session } from "./api";
import { Alerts, Live, useAlerts } from "./live";
import { ApprovalsScreen, RequestsScreen } from "./screens/Approvals";
import { AuditLog } from "./screens/AuditLog";
import { BillScreen } from "./screens/Bill";
import { BillingScreen, BillsScreen, OrderToBill } from "./screens/Billing";
import { DayScreen, DaysScreen } from "./screens/Days";
import { EmergencyScreen } from "./screens/Emergency";
import { ChoosePassword, ForgotPassword, ResetPassword, SetUp, SignIn } from "./screens/Entrance";
import { KitchenScreen, SoldOutScreen } from "./screens/Kitchen";
import { DishForm, MenuScreen, QrScreen } from "./screens/MenuEditor";
import { MyAccount } from "./screens/MyAccount";
import { OrderScreen, OrdersScreen } from "./screens/Orders";
import { PickDishes } from "./screens/PickDishes";
import { ReportsScreen } from "./screens/Reports";
import { RestaurantDetails } from "./screens/RestaurantDetails";
import { Roles } from "./screens/Roles";
import { MoneyRulesScreen, ServiceSettingsScreen } from "./screens/Rules";
import { TableSetup, TablesScreen } from "./screens/Tables";
import { TeamScreen } from "./screens/Team";
import { TillScreen, TillsScreen } from "./screens/Till";
import { TodayScreen } from "./screens/Today";
import { setSession, useMe, useSession, useSessionWatch } from "./session";
import { Button, Loading, PageHead } from "./ui";

type Screen = { path: string; name: string; needs: string; element: ReactNode; inside?: Record<string, ReactNode>; wide?: boolean };

/* Any one of the permissions in `needs` opens a screen. The first screen a person has is their home.
   The server checks every call by itself; this list only decides what is shown. */
const SCREENS: Screen[][] = [
  [
    { path: "today", name: "Today", needs: "see_sales approve_requests", element: <TodayScreen /> },
    { path: "billing", name: "Billing", needs: "take_payments", element: <BillingScreen />, inside: { ":orderId": <OrderToBill /> } },
    { path: "kitchen", name: "Kitchen", needs: "work_kitchen", element: <KitchenScreen />, wide: true },
    { path: "tables", name: "Tables", needs: "take_orders watch_service manage_tables", element: <TablesScreen />, inside: { setup: <TableSetup /> } },
    {
      path: "orders",
      name: "Orders",
      needs: "take_orders watch_service manage_orders",
      element: <OrdersScreen />,
      inside: { ":orderId": <OrderScreen />, ":orderId/add": <PickDishes /> },
    },
    { path: "bills", name: "Bills", needs: "take_payments see_sales", element: <BillsScreen />, inside: { ":billId": <BillScreen /> } },
    { path: "till", name: "My till", needs: "take_payments", element: <TillScreen /> },
    { path: "sold-out", name: "Sold out", needs: "mark_availability", element: <SoldOutScreen /> },
    { path: "requests", name: "My requests", needs: "take_orders take_payments", element: <RequestsScreen /> },
  ],
  [
    { path: "approvals", name: "Approvals", needs: "approve_requests", element: <ApprovalsScreen /> },
    { path: "tills", name: "Tills", needs: "approve_requests see_sales", element: <TillsScreen /> },
    { path: "days", name: "Days", needs: "approve_requests see_sales", element: <DaysScreen />, inside: { ":day": <DayScreen /> } },
    { path: "reports", name: "Reports", needs: "see_sales", element: <ReportsScreen /> },
  ],
  [
    { path: "menu", name: "Menu", needs: "manage_menu", element: <MenuScreen />, inside: { "dish/:dishId": <DishForm /> } },
    { path: "qr", name: "QR code", needs: "manage_menu edit_restaurant", element: <QrScreen /> },
    { path: "service", name: "Service", needs: "edit_service_settings", element: <ServiceSettingsScreen /> },
    { path: "money-rules", name: "Money rules", needs: "edit_money_rules", element: <MoneyRulesScreen /> },
    { path: "team", name: "Team", needs: "manage_team", element: <TeamScreen /> },
    { path: "roles", name: "Roles", needs: "edit_roles", element: <Roles /> },
    { path: "restaurant", name: "Restaurant", needs: "edit_restaurant", element: <RestaurantDetails /> },
    { path: "emergency", name: "Emergency access", needs: "edit_roles", element: <EmergencyScreen /> },
    { path: "audit", name: "Audit log", needs: "view_audit_log", element: <AuditLog /> },
  ],
];
/* What fits at the bottom of a phone, most useful first. */
const ON_PHONES = ["today", "billing", "kitchen", "tables", "orders", "till", "approvals", "sold-out", "requests"];

export function App() {
  const { data: session, error } = useSession();
  if (!session) {
    return (
      <main className="p-6">
        <Loading error={error} />
      </main>
    );
  }
  if (!session.set_up) return <SetUp />;
  if (!session.me) {
    return (
      <Routes>
        <Route path="forgot" element={<ForgotPassword />} />
        <Route path="reset/:who/:token" element={<ResetPassword />} />
        <Route path="*" element={<SignIn />} />
      </Routes>
    );
  }
  if (session.me.must_change_password) return <ChoosePassword />;
  return <Workspace session={session} />;
}

function Workspace({ session }: { session: Session }) {
  useSessionWatch(session.idle_seconds);
  return (
    <Live>
      <Alerts />
      <Rooms restaurant={session.restaurant ?? ""} />
    </Live>
  );
}

function Rooms({ restaurant }: { restaurant: string }) {
  const me = useMe();
  const alerts = useAlerts().filter((alert) => alert.kind !== "decided"); // nothing left to do about those
  const groups = SCREENS.map((group) => group.filter((screen) => screen.needs.split(" ").some((code) => me.permissions.includes(code))));
  const mine = groups.flat();
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    // Moving to another screen closes the phone menu.
    setMenuPath(pathname);
    setMenuOpen(false);
  }
  useEffect(() => {
    document.title = `${alerts.length ? `(${alerts.length}) ` : ""}${restaurant}`;
  }, [alerts.length, restaurant]);
  useEffect(() => {
    scrollTo(0, 0);
  }, [pathname]);

  const waiting = (path: string) => alerts.filter((alert) => alert.to.split("/")[1] === path).length;
  const quick = ON_PHONES.map((path) => mine.find((screen) => screen.path === path))
    .filter((screen) => screen !== undefined)
    .slice(0, 4);
  const wide = mine.find((screen) => screen.path === pathname.split("/")[1])?.wide;

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[13.5rem_minmax(0,1fr)] print:block">
      <div
        id="menu"
        className={`${menuOpen ? "flex" : "hidden"} border-line bg-panel max-md:fixed max-md:inset-0 max-md:bottom-16 max-md:z-10 md:sticky md:top-0 md:flex md:h-dvh md:border-r print:hidden flex-col overflow-y-auto px-2 pb-3`}
      >
        <Link to="/" className="truncate px-3 py-4 text-lg font-semibold">
          {restaurant}
        </Link>
        <nav aria-label="Main" className="flex-1 divide-y divide-line">
          {groups.map(
            (group, i) =>
              group.length > 0 && (
                <div key={i} className="py-2 first:pt-0">
                  {group.map((screen) => (
                    <MenuLink key={screen.path} to={`/${screen.path}`} name={screen.name} waiting={waiting(screen.path)} />
                  ))}
                </div>
              ),
          )}
        </nav>
        <div className="border-t border-line pt-3">
          <MenuLink to="/me" name={me.full_name} detail={me.role_name} />
          <SignOut />
        </div>
      </div>
      <main className={`mx-auto w-full p-4 max-md:pb-24 md:p-8 ${wide ? "" : "max-w-6xl"}`}>
        <Catch key={pathname}>
        <Routes>
          <Route index element={<Navigate to={mine[0] ? `/${mine[0].path}` : "/me"} replace />} />
          <Route path="me" element={<MyAccount />} />
          {mine.map((screen) => (
            <Route key={screen.path} path={screen.path}>
              <Route index element={screen.element} />
              {Object.entries(screen.inside ?? {}).map(([path, element]) => (
                <Route key={path} path={path} element={element} />
              ))}
            </Route>
          ))}
          <Route path="*" element={<NotHere />} />
        </Routes>
        </Catch>
      </main>
      <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-10 flex h-16 border-t border-line bg-panel md:hidden print:hidden">
        {quick.map((screen) => (
          <NavLink
            key={screen.path}
            to={`/${screen.path}`}
            className="relative grid flex-1 place-items-center px-1 text-center text-base leading-tight font-medium text-quiet aria-[current=page]:bg-raised aria-[current=page]:text-accent"
          >
            <span>
              {screen.name}
              <Count n={waiting(screen.path)} />
            </span>
          </NavLink>
        ))}
        <button type="button" aria-expanded={menuOpen} aria-controls="menu" onClick={() => setMenuOpen(!menuOpen)} className="flex-1 text-base font-medium text-quiet aria-expanded:text-accent">
          {menuOpen ? "Close" : "More"}
        </button>
      </nav>
    </div>
  );
}

/** A fault on one screen must not take the others with it. */
class Catch extends Component<{ children: ReactNode }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <>
        <PageHead title="This screen stopped working" />
        <p className="mb-4 text-quiet">Nothing you saved is lost. Load it again, or go on with another screen.</p>
        <Button kind="main" onClick={() => location.reload()}>
          Load again
        </Button>
      </>
    );
  }
}

function Count({ n }: { n: number }) {
  return (
    n > 0 && (
      <>
        {" "}
        <span className="rounded-full bg-accent px-1.5 text-base font-semibold text-on-accent tabular-nums">{n}</span>
      </>
    )
  );
}

function MenuLink({ to, name, detail, waiting = 0 }: { to: string; name: string; detail?: string; waiting?: number }) {
  return (
    <NavLink
      to={to}
      className="block rounded-md px-3 py-1.5 hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-accent"
    >
      <span className="flex items-center justify-between gap-2 font-medium">
        <span className="truncate">{name}</span>
        <Count n={waiting} />
      </span>
      {detail && <span className="block text-base text-quiet">{detail}</span>}
    </NavLink>
  );
}

function SignOut() {
  const signOut = useMutation({ mutationFn: () => call<Session>("POST", "sign-out"), onSuccess: setSession });
  return (
    <button
      type="button"
      onClick={() => signOut.mutate()}
      disabled={signOut.isPending}
      className="w-full rounded-md px-3 py-2 text-left font-medium hover:bg-raised"
    >
      Sign out
    </button>
  );
}

function NotHere() {
  return (
    <>
      <PageHead title="Nothing here" />
      <p className="mb-4 text-quiet">This page does not exist, or your role does not include it.</p>
      <Link to="/" className="text-accent underline">
        Go to your home screen
      </Link>
    </>
  );
}
