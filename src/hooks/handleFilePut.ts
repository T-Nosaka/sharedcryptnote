import { extname } from 'path';
import * as Encoding from 'encoding-japanese';
import { encryptChi, validatePassword } from '@/app/lib/clientcrypto';
import { DEFAULTENCODE, encryptExtensions } from '@/app/utils/constants';
import { putRawFile } from './rawfile';

/*
 * ファイル保存。.chi はブラウザ側で暗号化してから暗号文だけ送る（E2EE）。
 */
export function useHandleFilePut(
    setMessage: (str: string) => void,
    setLoading: (status: boolean) => void,
    callback?: (contents:string) => void ) {
  return async (
    gitinfostr: string,
    fileEncoding: string,
    editingFilePath : string,
    content : string,
    password: string,
  ) => {
    try {
        setLoading(true);
        const fileExtension = extname(editingFilePath);
        if (encryptExtensions.includes(fileExtension.toLowerCase())) {
            const pwError = validatePassword(password);
            if (pwError) {
                setMessage(`Error: ${pwError}`);
                return;
            }
            // 平文バイト列はファイルの文字コードで作る（従来のサーバー側変換と同じ）
            let plainBytes: Uint8Array;
            if (fileEncoding == DEFAULTENCODE) {
                plainBytes = new TextEncoder().encode(content);
            } else {
                const unicodeArray = Encoding.stringToCode(content);
                const converted = Encoding.convert(unicodeArray, {
                    to: fileEncoding as unknown as Encoding.Encoding,
                    from: 'UNICODE',
                });
                plainBytes = new Uint8Array(converted);
            }
            const ciphertext = await encryptChi(password, plainBytes);
            await putRawFile(gitinfostr, editingFilePath, fileExtension, ciphertext);
            if (callback)
                callback(content);
            return;
        }
        const response = await fetch('/api/file-content/put', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gitinfostr: gitinfostr, fileEncoding:fileEncoding, editingFilePath: editingFilePath, fileExtension: fileExtension, content:content }),
        });
        const data = await response.json();
        if (response.ok) {
            if (callback)
                callback(data.content);
        } else {
            setMessage(`Error: ${data.error}`);
        }
    } catch (error) {
        setMessage(`Error: ${error instanceof Error ? error.message : 'An unexpected error occurred.'}`);
        console.error(error);
    } finally {
        setLoading(false);
    }
  };
}
