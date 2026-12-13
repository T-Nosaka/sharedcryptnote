/*
 * Git Remote 追加・修正・削除
 */
export type RemoteAction = 'add' | 'update' | 'delete';

export function useHandleGitRemote(
  setLoading: ( status:boolean) => void,
  setMessage: (str: string) => void,
  callback?: () => void  ) {
  return async ( gitinfostr:string, action: RemoteAction, url: string, sshkey: string ) => {
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/git/remote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gitinfostr: gitinfostr, action: action, url: url, sshkey: sshkey }),
      });
      const data = await response.json();
      if (response.ok) {
        setMessage(data.message);
        if (callback) {
          callback();
        }
      } else {
        setMessage(`Error: ${data.error}`);
      }
    } catch (error) {
      setMessage('An unexpected error occurred.');
      console.error(error);
    } finally {
      setLoading(false);
    }
  };
}
