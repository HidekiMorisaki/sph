# SPH LDAPと外部Kerberos

外部Kerberosを設定すると、LDAPクライアントがSASL GSSAPIでSPHへ接続できる。
KDCがチケットを発行し、SPHが従業員の資格情報移行、アカウント状態と権限を判定する。
利用者principalの名前部分をSPHのユーザー名に合わせる。同じrealmの単一コンポーネントprincipalを使用する。

## 接続準備

1. クライアントがKDCとSPHのDNS名を解決できること、時刻が同期していることを確認する。
2. SPHをLDAPホスト名で導入する。例えば`LDAP_HOSTNAME=sph.example.test`とし、LDAPサーバー証明書にその名前を含める。クライアントにSPH LDAPのCAを登録する。
3. KDCの管理者に、SPHのTLSホスト名とrealmを組み合わせたサービスprincipalを登録してもらう。例は`ldap/sph.example.test@EXAMPLE.TEST`。
4. SPHで対象従業員を有効にし、共通資格情報への移行を完了する。システム設定のLDAPで外部公開を有効にする。

## プロファイルとkeytabの導入

ホスト上の保護されたディレクトリーに、KDCで発行したサービスkeytabを`ldap.keytab`として置く。
同じ場所に`profile.json`を作る。realmの大小文字はKDCの定義に合わせる。

```json
{
  "realm": "EXAMPLE.TEST",
  "kdcs": [
    { "host": "kdc.example.test", "port": 88 }
  ]
}
```

SPHの製品チェックアウトから、実際の入力先に置き換えて実行する。

```sh
docker compose -f docker-compose.local.yml run --rm --no-deps -v "/protected/sph-kerberos:/kerberos-input:ro" ldap-initialization node /app/install-kerberos-profile.mjs install
docker compose -f docker-compose.local.yml restart ldap
```

Windowsではホスト側に`C:/Protected/sph-kerberos`などの絶対パスを指定する。
読み込んだkeytabのサービスprincipalを検証した上で、新しい世代を保護されたLDAP設定volumeへ書き込む。
有効なプロファイルは検証成功後に切り替わる。管理APIの`GET /v1/ldap-settings`で
`kerberosEnabled`、`kerberosRealm`、`kerberosServicePrincipal`を確認できる。
[Docker Composeの一回限りの実行](https://docs.docker.com/reference/cli/docker/compose/run/)

Kerberosを設定したクライアントで利用者チケットを取得し、SPHの認可DNを照合する。

```sh
kinit employee1@EXAMPLE.TEST
ldapwhoami -Q -Y GSSAPI -o sasl_cbinding=tls-endpoint -H ldaps://sph.example.test
```

## 更新・停止・復元

keytabを更新するときは、KDC側で新しい鍵を発行して保護領域へ渡し、導入コマンドとLDAP再起動を再実行する。
クライアントで新しいチケットを取得し、GSSAPI Bindを確認する。
プロファイルを停止する場合は以下を実行する。

```sh
docker compose -f docker-compose.local.yml run --rm --no-deps ldap-initialization node /app/install-kerberos-profile.mjs disable
docker compose -f docker-compose.local.yml restart ldap
```

取込み済みkeytabとプロファイルはLDAP設定volume、リプレイキャッシュはLDAPデータvolumeに保存する。
[整合チェックポイント](Backup_Update_and_Restore.md)に両領域を含める。
過去のkeytabを含むvolumeとバックアップのアクセスを制限し、復元時はKDC側の現在の鍵と照合する。

## 個人の検証環境でMIT Kerberosを準備する

専用Ubuntu環境でMIT Kerberosを利用できる。`EXAMPLE.TEST`と`kdc.example.test`は検証用の例。
KDCを初期化するときは、管理用パスワードを対話入力する。
[Ubuntu ServerのKerberos導入手順](https://ubuntu.com/server/docs/how-to/kerberos/install-a-kerberos-server/)

```sh
sudo apt update
sudo apt install krb5-kdc krb5-admin-server krb5-user
sudo krb5_newrealm
sudo kadmin.local
```

`kadmin.local`で利用者とサービスprincipalを作成する。`ktadd -norandkey`で既存のサービス鍵をファイルへ出力し、
保護された経路でSPHホストの入力用ディレクトリーへ渡す。
[MIT Kerberosのprincipalとkeytab管理](https://www.mit.edu/~kerberos/krb5-latest/doc/admin/admin_commands/kadmin_local.html)

```text
addprinc employee1
addprinc -randkey ldap/sph.example.test
ktadd -norandkey -k /root/ldap.keytab ldap/sph.example.test
quit
```
