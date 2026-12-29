#ifndef PLC_SCAN_H
#define PLC_SCAN_H
#include <string>
struct PlcProgram;

PlcProgram *plc_scan_program();
void plc_scan_open(PlcProgram *p);                       /* takes ownership */
bool plc_scan_replace(PlcProgram *p, std::string &error); /* takes ownership on success */
void plc_scan_close();
int  plc_scan_start();
int  plc_scan_pause();
void plc_scan_resume();
void plc_scan_stop();
int  plc_scan_is_running();
int  plc_rt_status();
#endif
