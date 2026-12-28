#!/bin/bash
# 构建并部署定制禅道镜像到7.9
set -e

SSH_KEY="/mnt/d/wangb/ssh/7.9服务器/id_ed25519_79"
SSH_OPTS="-o GSSAPIAuthentication=no -o ControlMaster=no -o ControlPath=none -o StrictHostKeyChecking=no -o ConnectTimeout=30"
REMOTE="root@120.79.17.9"

echo ">>> 1. 上传定制文件到7.9..."
scp $SSH_OPTS $SSH_OPTS -r \
    ~/workspace/repos/orbit/zentao-custom/Dockerfile \
    ~/workspace/repos/orbit/zentao-custom/module \
    $REMOTE:/opt/zentao-custom/ 2>&1

echo ">>> 2. 在7.9上构建镜像..."
ssh $SSH_OPTS $REMOTE << 'SSHEOF'
cd /opt/zentao-custom
docker build -t zentao-custom:16.0 .
SSHEOF

echo ">>> 3. 停止旧容器..."
ssh $SSH_OPTS $REMOTE 'cd /opt/zentao && docker compose down'

echo ">>> 4. 更新docker-compose使用新镜像..."
ssh $SSH_OPTS $REMOTE << 'SSHEOF'
cd /opt/zentao
# 备份原compose
cp docker-compose.yml docker-compose.yml.bak
# 替换镜像名
sed -i 's|image: docker.io/easysoft/zentao:latest|image: zentao-custom:16.0|' docker-compose.yml
cat docker-compose.yml
SSHEOF

echo ">>> 5. 启动新容器..."
ssh $SSH_OPTS $REMOTE 'cd /opt/zentao && docker compose up -d'

echo ">>> 6. 等待启动..."
sleep 10

echo ">>> 7. 验证..."
ssh $SSH_OPTS $REMOTE 'docker ps --filter name=zentao --format "{{.Names}} {{.Status}} {{.Image}}"'

echo ">>> 8. 更新DB角色为中文..."
ssh $SSH_OPTS $REMOTE << 'SSHEOF'
docker exec zentao-db mysql -uroot -pzentao_root_2026 zentao -e "
UPDATE zt_team SET role='manager' WHERE role='manager';
UPDATE zt_team SET role='developer' WHERE role='developer';
SELECT DISTINCT role FROM zt_team;
"
SSHEOF

echo "=== 部署完成 ==="
