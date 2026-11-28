import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

export const base = '/api/v1';
export const publicDemo = import.meta.env.VITE_PUBLIC_DEMO ?? false;
export async function api(path, method = 'GET', data) {
  if (publicDemo) return (await import('./hosted-demo.js')).browserDemo().request(path, method, data);
  const response = await fetch(base + path, {
    method, credentials: 'same-origin',
    ...(data !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {})
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw Object.assign(new Error(result.error || 'Request failed.'), { status: response.status });
  return result.data;
}

const Workspace = createContext(null);
const changes = ['event:new', 'service:updated', 'incident:created', 'incident:updated', 'analysis:completed', 'project:updated', 'demo:finished'];

export function WorkspaceProvider({ children }) {
  const [user, setUser] = useState(undefined);
  const [authError, setAuthError] = useState('');
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(() => localStorage.getItem('ghosttrace-project'));
  const [connected, setConnected] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [simulation, setSimulation] = useState(false);
  const timer = useRef();
  const project = projects.find(record => record.id === selected) ?? projects[0];
  const projectId = project?.id;
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const refreshProjects = useCallback(async () => setProjects(await api('/projects')), []);
  const identify = useCallback(async () => {
    setAuthError('');
    try {
      const record = await api('/auth/me');
      await refreshProjects();
      setUser(record);
    } catch (error) {
      setProjects([]);
      setUser(null);
      if (error.status !== 401) setAuthError(error.message);
    }
  }, [refreshProjects]);
  useEffect(() => { void identify(); }, [identify]);
  const choose = id => {
    localStorage.setItem('ghosttrace-project', id);
    setSelected(id);
  };
  const signIn = async (route, data) => {
    const result = await api('/auth/' + route, 'POST', data ?? {});
    const owned = await api('/projects');
    setProjects(owned);
    setUser(result.user ?? result);
    if (result.project) choose(result.project.id);
    return result;
  };
  const signOut = async () => {
    await api('/auth/logout', 'POST', {});
    setUser(null);
    setProjects([]);
  };

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    let interval;
    const sync = () => api('/projects/' + projectId).then(record => {
      if (alive) setSimulation(record.simulationRunning);
    }).catch(() => {});
    const invalidate = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        refresh();
      }, 150);
    };
    const receive = (event, data) => {
      if (event === 'demo:finished') {
        setSimulation(false);
        setNotice(data?.error ?? 'Simulation completed.');
      }
      if (event === 'project:updated') void refreshProjects().catch(() => {});
      invalidate();
    };
    if (publicDemo) {
      let unsubscribe;
      void import('./hosted-demo.js').then(({ browserDemo }) => {
        if (!alive) return;
        unsubscribe = browserDemo().subscribe(receive);
        setConnected(true);
        invalidate();
        void sync();
      });
      return () => {
        alive = false;
        unsubscribe?.();
        clearTimeout(timer.current);
        timer.current = undefined;
        setConnected(false);
      };
    }
    const socket = io({ reconnection: true });
    socket.on('connect', () => socket.timeout(5000).emit('project:subscribe', projectId, (error, result) => {
      if (!alive) return;
      setConnected(!error && Boolean(result?.ok));
      invalidate();
      void sync();
    }));
    socket.on('disconnect', () => setConnected(false));
    for (const event of changes) socket.on(event, data => receive(event, data));
    interval = setInterval(() => {
      // REST remains authoritative if the socket drops or a delivery is missed.
      if (!socket.connected) {
        invalidate();
        void sync();
      }
    }, 5000);
    setSimulation(false);
    void sync();
    return () => {
      alive = false;
      clearInterval(interval);
      clearTimeout(timer.current);
      timer.current = undefined;
      socket.disconnect();
      setConnected(false);
    };
  }, [projectId, refresh, refreshProjects]);

  useEffect(() => {
    if (!notice) return;
    const clear = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(clear);
  }, [notice]);

  async function run(scenario) {
    setSimulation(true);
    try {
      await api(`/projects/${projectId}/demo/run`, 'POST', { scenario });
      setNotice('Simulation started. Events will appear live.');
    } catch (error) {
      setSimulation(false);
      throw error;
    }
  }

  return <Workspace.Provider value={{
    user, setUser, authError, identify, projects, project, projectId, choose, refreshProjects, connected,
    revision, refresh, notice, setNotice, signIn, signOut, simulation, run
  }}>{children}</Workspace.Provider>;
}

export const useWorkspace = () => useContext(Workspace);
export function useResource(path, follow = true) {
  const { revision } = useWorkspace();
  const version = follow ? revision : 0;
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!path) return;
    let active = true;
    api(path).then(data => {
      if (active) setResult({ path, data });
    }).catch(error => {
      if (active) setResult(prior => ({ path, data: prior.path === path ? prior.data : undefined, error: error.message }));
    });
    return () => { active = false; };
  }, [path, version]);
  return result.path === path ? result : {};
}
