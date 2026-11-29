FROM quay.io/lyfe00011/md:beta
WORKDIR /root/LyFE/
COPY . .
RUN git init && git config user.name "itsmeehhh" && git config user.email "itsmeehhh@users.noreply.github.com" && git remote add origin https://github.com/itsmeehhh/levanter-xd.git && git add -A && git commit -m "levanter-xd" --allow-empty
RUN git config --global credential.helper '!f() { echo username=x-access-token; echo password=$GITHUB_TOKEN; }; f'
RUN yarn install
CMD ["npm", "start"]
