import { useEffect, useState, useSyncExternalStore } from "react";
import { RoomClient } from "./net/roomClient.ts";
import { getPrefs, setPrefs } from "./prefs.ts";
import { Home } from "./ui/Home.tsx";
import { Room } from "./ui/Room.tsx";

const invitedTo = () => /^\/r\/(\d{4})$/.exec(location.pathname)?.[1] ?? null;

export default function App() {
  const [client, setClient] = useState<RoomClient | null>(null);
  if (!client) return <Home invited={invitedTo() ?? getPrefs().lastRoom} reason={null} onEnter={(code) => setClient(enter(code))} />;
  return <Session key={client.code} client={client} onEnter={(code) => setClient(enter(code))} />;
}

function enter(code: string) {
  // Reloading, or sharing the address bar, leads back to the same room.
  history.replaceState(null, "", `/r/${code}`);
  setPrefs({ lastRoom: code });
  return new RoomClient(code);
}

function Session({ client, onEnter }: { client: RoomClient; onEnter: (code: string) => void }) {
  const { status, reason } = useSyncExternalStore(client.subscribe, client.getSnapshot);
  useEffect(() => {
    client.open();
    return () => client.close();
  }, [client]);
  useEffect(() => {
    // A room that turned us away is not one to come back to.
    if (reason) {
      setPrefs({ lastRoom: null });
      history.replaceState(null, "", "/");
    }
  }, [reason]);
  if (status === "closed" && reason) return <Home invited={null} reason={reason} onEnter={onEnter} />;
  return <Room client={client} />;
}
