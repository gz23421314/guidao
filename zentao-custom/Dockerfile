FROM easysoft/zentao:latest

# 覆盖定制文件到禅道源码
COPY module/common/lang/zh-cn.php /var/www/zentaopms/module/common/lang/zh-cn.php
COPY module/common/lang/menu.php /var/www/zentaopms/module/common/lang/menu.php
COPY module/project/view/managemembers.html.php /var/www/zentaopms/module/project/view/managemembers.html.php
COPY module/project/view/team.html.php /var/www/zentaopms/module/project/view/team.html.php
COPY module/execution/lang/zh-cn.php /var/www/zentaopms/module/execution/lang/zh-cn.php

# 删除安装和升级入口（安全要求）
RUN rm -f /var/www/zentaopms/www/install.php /var/www/zentaopms/www/upgrade.php

# 修复权限
RUN chmod -R 777 /var/www/zentaopms/www/data && \
    chmod -R 777 /var/www/zentaopms/tmp && \
    chown -R www-data:www-data /var/www/zentaopms
