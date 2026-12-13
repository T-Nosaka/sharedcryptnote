import { UserInfo } from '@/app/models/userinfo';
import { GitInfo } from '@/app/models/gitinfo';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '@/app/lib/auth';
import { isEmailAllowed } from '@/app/lib/allowlist';
import { getServerSession } from 'next-auth';

/*
 * Git ローカル新規作成 ハンドラ
 */
export async function POST(req: NextRequest) {
  try {
    const { name } = await req.json();

    const session = await getServerSession(authOptions);

    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }
    if (!session) {
      return NextResponse.json({ error: 'session is required' }, { status: 400 });
    }
    // ALLOWUSERS 制限: 許可外メアドは 403（既存セッション対策）
    if (!isEmailAllowed(session.user?.email)) {
      return NextResponse.json({ error: 'Forbidden: email not allowed' }, { status: 403 });
    }

    // リポジトリ名の検証
    const nameError = GitInfo.validateRepoName(name);
    if (nameError) {
      return NextResponse.json({ error: nameError }, { status: 400 });
    }

    //ユーザー取得
    const userinfo : UserInfo = session.user.info;

    //Git ローカル新規作成処理
    await userinfo.gitinit(name);

    return NextResponse.json({ message: 'Local repository created successfully!' });

  } catch (error) {
    console.error('Error during git init:', error);
    const message = error instanceof Error ? error.message : String(error);

    return NextResponse.json({ error: `Failed to create local repository. ${message}` }, { status: 500 });
  }
}
