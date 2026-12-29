; check_password.asm — Windows x64 (NASM)
; int check_password(const uint8_t* buf, int len)
; Windows x64 ABI: RCX = buf, EDX = len
default rel

section .text
global check_password

check_password:
    mov eax, edx
    ret