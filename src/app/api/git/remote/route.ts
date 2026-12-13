import { UserInfo } from '@/app/models/userinfo';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '@/app/lib/auth';
import { isEmailAllowed } from '@/app/lib/allowlist';
import { getServerSession } from 'next-auth';

/*
 * Git Remote 追加・修正・削除 ハンドラ
 * action: 'add' | 'update' | 'delete'（origin固定）
 */
export async function POST(req: NextRequest) {
  try {
    const { gitinfostr, action, url, sshkey } = await req.json();

    const session = await getServerSession(authOptions);

    if (!gitinfostr) {
      return NextResponse.json({ error: 'gitinfostr is required' }, { status: 400 });
    }
    if (!session) {
      return NextResponse.json({ error: 'session is required' }, { status: 400 });
    }
    // ALLOWUSERS 制限: 許可外メアドは 403（既存セッション対策）
    if (!isEmailAllowed(session.user?.email)) {
      return NextResponse.json({ error: 'Forbidden: email not allowed' }, { status: 403 });
    }

    //ユーザー取得
    const userinfo : UserInfo = session.user.info;
    const gitinfo = await userinfo.getGitInfo(gitinfostr);
    if (!gitinfo) {
      return NextResponse.json({ error: 'gitinfo is required' }, { status: 400 });
    }

    let modifysshkey = undefined;
    if (sshkey && sshkey.length > 0) {
      modifysshkey = sshkey + "\n"; // SSH鍵は改行を含む
    }

    switch (action) {
      case 'add':
        await gitinfo.AddRemote(url ?? '', modifysshkey);
        break;
      case 'update':
        await gitinfo.UpdateRemote(url ?? '', modifysshkey);
        break;
      case 'delete':
        await gitinfo.DeleteRemote();
        break;
      default:
        return NextResponse.json({ error: 'action is invalid' }, { status: 400 });
    }

    // SSHキーの変更を info.json へ反映
    await userinfo.updateGitInfo(gitinfo);

    return NextResponse.json({ message: 'Remote updated successfully!' });

  } catch (error) {
    console.error('Error during git remote:', error);
    const message = error instanceof Error ? error.message : String(error);

    return NextResponse.json({ error: `Failed to update remote. ${message}` }, { status: 500 });
  }
}
