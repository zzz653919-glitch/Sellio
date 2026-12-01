/**
 * The card editor on its own (the Product cards section was removed): it opens from AI photo (✏️ Edit the card)
 * and from My Projects, and "back" returns to the AI photo project it came from.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Spinner } from "../components/ui";
import { get } from "../lib/api";
import { CardEditor } from "./CardsTab";

export default function EditorPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const card = params.get("card"), group = params.get("group"), from = params.get("from");
  // from My Projects only the set is known: open its first card
  const first = useQuery({
    queryKey: ["cards", "first-of", group], enabled: Boolean(!card && group),
    queryFn: () => get<{ items: { id: string; groupId: string }[] }>("/cards").then((r) => r.items.find((c) => c.groupId === group)?.id ?? null),
  });
  useEffect(() => {
    if (!card && first.data) setParams({ tab: "cards", card: first.data, ...(from ? { from } : {}) }, { replace: true });
  }, [card, first.data, from, setParams]);
  const back = () => nav(from ? `/studio?tab=scene&project=${from}` : group ? "/projects" : "/studio");
  if (card) return <CardEditor key={card} id={card} onBack={back} onOpen={(next) => setParams({ tab: "cards", card: next, ...(from ? { from } : {}) })} />;
  if (group && (first.isLoading || first.data)) return <div className="grid place-items-center py-16"><Spinner /></div>;
  return <Navigate to="/studio" replace />;
}
