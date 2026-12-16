'use client';

import React, { useState } from 'react';
import { Repo } from "../models/gitinfo";
import { RemoteAction } from "@/hooks/handleGitRemote";
import { useTranslations } from 'next-intl';

/*
 * リポジトリ状態と操作
 */
export function RepositoryState({
  loading,
  repo,
  selectRepo,
  gitBranch,
  gitStatusAhead,
  gitStatusBehind,
  gitHasRemote,
  gitRemoteUrl,
  gitHasUpstream,
  gitStatusList,
  commitmessage,
  setCommitMessage,
  handleGitReset,
  handleGitCommit,
  handleGitPush,
  handleGitPull,
  handleGitRebase,
  handleGitLog,
  handleGitRemote,
  handleRepoExit,
}: {
  loading: boolean;
  repo: Repo | undefined;
  selectRepo: string;
  gitBranch: string;
  gitStatusAhead: number;
  gitStatusBehind: number;
  gitHasRemote: boolean;
  gitRemoteUrl: string;
  gitHasUpstream: boolean;
  gitStatusList: { path: string; index: string, working_dir: string }[];
  commitmessage: string;
  setCommitMessage: (value: string) => void;
  handleGitReset: (gitinfostr:string) => void;
  handleGitCommit: (gitinfostr:string, commitmessage:string) => void;
  handleGitPush: (gitinfostr:string) => void;
  handleGitPull: (gitinfostr:string) => void;
  handleGitRebase: (gitinfostr:string) => void;
  handleGitLog: (gitinfostr:string) => void;
  handleGitRemote: (gitinfostr:string, action: RemoteAction, url: string, sshkey: string) => void;
  handleRepoExit: () => void;
}) {
  const t = useTranslations('repoState');
  const tConfirm = useTranslations('confirm');
  const [remoteUrlInput, setRemoteUrlInput] = useState<string>(gitRemoteUrl);
  const [remoteSshkey, setRemoteSshkey] = useState<string>('');

  return (

            <div className="mt-4 p-6 border border-gray-700 rounded-lg w-full sm:max-w-xl bg-gray-800 shadow-lg" style={{maxWidth:600}}>
              <div className="modal-header">
                <p><span className="text-white">📕{repo?.name}</span></p>
                <button className="modal-close-btn" onClick={() => handleRepoExit()}>&times;</button>
              </div>
              <p>{t('branch', { branch: gitBranch })}</p>
              <p>{t('syncStatus')}
                {gitHasRemote ? (
                <span className={(gitStatusAhead > 0 || gitStatusBehind > 0) ? "text-yellow-400 blinking-text" : ""}>
                  {gitStatusAhead > 0 && t('ahead', { count: gitStatusAhead })}
                  {gitStatusBehind > 0 && t('behind', { count: gitStatusBehind })}
                  {(gitStatusAhead === 0 && gitStatusBehind === 0) && (gitHasUpstream ? t('synced') : t('notPushed'))}
                </span>
                ) : (
                <span>{t('localOnly')}</span>
                )}
              </p>
              {gitHasRemote && (
                <p className="text-gray-400 text-sm break-all">{t('remote', { url: gitRemoteUrl })}</p>
              )}
              {gitStatusList.length > 0 ? (
                <div>
                  <p>{t('changedFiles', { count: gitStatusList.length })}</p>
                  <input
                    type="text"
                    value={commitmessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder={t('commitPlaceholder')}
                    className="flex-grow w-full p-2 border border-gray-600 rounded-md bg-gray-700 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    disabled={loading}
                  />
                </div>
                ):(null)}

              <div className="mt-4 p-6 border border-gray-700 rounded-lg w-full sm:max-w-xl bg-gray-800 shadow-lg" style={{maxWidth:600}}>
                {gitBranch == "(no" && gitStatusList.length == 0 ? (
                  <div>
                  {/* リベース */}
                    <button
                      onClick={() => handleGitRebase(selectRepo)}
                      disabled={loading}
                      className="px-6 py-2 bg-red-600 text-white rounded-md hover:bg-blue-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                    >
                      {t('resolve')}
                    </button>
                  </div>
                  ):(null)}

                {gitStatusList.length > 0 ? (
                <div>
                {/* リセット */}
                  <button
                    onClick={() => handleGitReset(selectRepo)}
                    disabled={loading}
                    className="px-6 py-2 bg-red-600 text-white rounded-md hover:bg-red-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                  >
                    {t('restore')}
                  </button>

                {/* コミット */}
                  <button
                    onClick={() => handleGitCommit( selectRepo, commitmessage )}
                    disabled={loading || commitmessage.length == 0 }
                    className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                  >
                    {t('save')}
                  </button>
                </div>
              ) : gitHasRemote ? (
                <div>
                {/* PUSH（upstreamが無い初回pushも可能にする） */}
                  <button
                    onClick={() => handleGitPush( selectRepo )}
                    disabled={loading || (gitStatusAhead == 0 && gitHasUpstream)}
                    className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                  >
                    📕➡︎☁️
                  </button>
                {/* PULL */}
                  <button
                    onClick={() => handleGitPull( selectRepo )}
                    disabled={loading || gitStatusBehind == 0}
                    className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                  >
                    ☁️➡︎📕
                  </button>
                </div>
              ) : (null)}

              <button
                onClick={()=>handleGitLog(selectRepo)}
                disabled={loading}
                className="w-full sm:w-auto px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
              >
                {t('history')}
              </button>
            </div>

            {/* リモート設定 */}
            <details className="w-full mt-4 border border-gray-700 rounded-lg" style={{maxWidth:600}}>
              <summary className="cursor-pointer p-4 font-semibold text-blue-300 hover:bg-gray-800 rounded-t-lg">
                {gitHasRemote ? t('remoteSettings') : t('remoteAdd')}
              </summary>
              <div className="flex flex-col items-center space-y-4 p-4 border-t border-gray-700">
                <input
                  type="text"
                  value={remoteUrlInput}
                  onChange={(e) => setRemoteUrlInput(e.target.value)}
                  placeholder={t('remoteUrlPlaceholder')}
                  className="w-full p-2 border border-gray-600 rounded-md bg-gray-700 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  disabled={loading}
                />
                <textarea
                  value={remoteSshkey}
                  onChange={(e) => setRemoteSshkey(e.target.value)}
                  placeholder={gitHasRemote ? t('sshKeyChangePlaceholder') : t('sshKeyPlaceholder')}
                  className="w-full p-2 border border-gray-600 rounded-md bg-gray-700 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                  disabled={loading}
                  rows={4}
                />
                {!gitHasRemote && (
                  <p className="text-gray-400 text-sm">
                    {t('emptyRemoteNote')}
                  </p>
                )}
                {gitHasRemote ? (
                  <div className="flex w-full space-x-4">
                    <button
                      onClick={() => handleGitRemote(selectRepo, 'update', remoteUrlInput, remoteSshkey)}
                      disabled={loading || !remoteUrlInput}
                      className="flex-1 px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                    >
                      {t('update')}
                    </button>
                    <button
                      onClick={() => {
                        if (window.confirm(tConfirm('deleteRemote'))) {
                          handleGitRemote(selectRepo, 'delete', '', '');
                        }
                      }}
                      disabled={loading}
                      className="flex-1 px-6 py-2 bg-red-600 text-white rounded-md hover:bg-red-900 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                    >
                      {t('delete')}
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => handleGitRemote(selectRepo, 'add', remoteUrlInput, remoteSshkey)}
                    disabled={loading || !remoteUrlInput}
                    className="w-full px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:bg-gray-500 disabled:cursor-not-allowed transition-colors"
                  >
                    {t('add')}
                  </button>
                )}
              </div>
            </details>

          </div>
  );
}
