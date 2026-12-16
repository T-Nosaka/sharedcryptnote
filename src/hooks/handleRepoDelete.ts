
import { useTranslations } from 'next-intl';

/*
 * Repo delete
 */
export function useHandleRepoDelete(
    setLoading: ( status:boolean) => void,
    setMessage: (str: string) => void,
    callback?: () => void
) {
  const t = useTranslations('confirm');
  return async (reponame: string) => {
    if (!window.confirm(t('deleteRepo', { name: reponame }))) {
      return;
    }

    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/git/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reponame: reponame }),
      });
      const data = await response.json();
      if (response.ok) {
        if(callback)
          callback();
      } else {
        setMessage(`Error: ${data.error}`);
      }
    } catch (error) {
      console.error(error);
      setMessage(`An unexpected error occurred.${error}`);
    } finally {
      setLoading(false);
    }
  };
}
