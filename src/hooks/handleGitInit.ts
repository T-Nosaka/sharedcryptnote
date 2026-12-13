/*
 * Git ローカル新規作成
 */
export function useHandleGitInit(
  setLoading: ( status:boolean) => void,
  setMessage: (str: string) => void,
  callback?: () => void  ) {
  return async ( name: string ) => {
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/git/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name:name }),
      });
      const data = await response.json();
      if (response.ok) {
        setMessage(data.message);
        if (callback)
            callback();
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
