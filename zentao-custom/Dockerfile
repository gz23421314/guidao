FROM easysoft/zentao:latest

# 覆盖定制文件到禅道源码
COPY module/common/lang/zh-cn.php /var/www/zentaopms/module/common/lang/zh-cn.php
COPY module/common/lang/menu.php /var/www/zentaopms/module/common/lang/menu.php
COPY module/project/view/managemembers.html.php /var/www/zentaopms/module/project/view/managemembers.html.php
COPY module/project/view/team.html.php /var/www/zentaopms/module/project/view/team.html.php
COPY module/execution/lang/zh-cn.php /var/www/zentaopms/module/execution/lang/zh-cn.php
COPY module/user/view/login.html.php /var/www/zentaopms/module/user/view/login.html.php

# story模块优化：默认不需要评审 + 创建时直接关联项目 + 批量创建加项目选择+校验
COPY module/story/config.php /var/www/zentaopms/module/story/config.php
COPY module/story/control.php /var/www/zentaopms/module/story/control.php
COPY module/story/view/create.html.php /var/www/zentaopms/module/story/view/create.html.php
COPY module/story/view/batchcreate.html.php /var/www/zentaopms/module/story/view/batchcreate.html.php

# 隐藏关联需求按钮（创建时已直接关联项目，无需单独关联）
COPY module/execution/view/story.html.php /var/www/zentaopms/module/execution/view/story.html.php

# 替换logo图片（禅道logo → 轨道logo）
COPY assets/zt-logo.png /var/www/zentaopms/www/theme/default/images/main/zt-logo.png

# 删除安装和升级入口（安全要求）
RUN rm -f /var/www/zentaopms/www/install.php /var/www/zentaopms/www/upgrade.php

# 修复权限
RUN chmod -R 777 /var/www/zentaopms/www/data && \
    chmod -R 777 /var/www/zentaopms/tmp && \
    chown -R www-data:www-data /var/www/zentaopms
